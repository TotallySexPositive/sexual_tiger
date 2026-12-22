import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { VoiceBasedChannel } from 'discord.js';
import {
    AudioPlayerStatus,
    StreamType,
    VoiceConnectionStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    joinVoiceChannel,
} from '@discordjs/voice';
import sanitize from 'sanitize-filename';
import youtubedl, { type Payload } from 'youtube-dl-exec';
import * as DAL from '../../../dal';
import * as UTIL from '../../../utils';
import type { CustomNodeJsGlobal } from '../../../types/CustomNodeJsGlobal';
import type { Server } from '../../../types/Server';
import {
    MAX_SOURCE_DURATION_SEC,
    MAX_SOURCE_FILE_BYTES,
    MIN_CLIP_DURATION_CS,
    type ActiveClipPreview,
} from './types';
import { safeUnlink } from './session';

declare const global: CustomNodeJsGlobal;

const execFileAsync = promisify(execFile);
const md5 = require('md5') as (message: string | Buffer) => string;

const FFPROBE_TIMEOUT_MS = 15_000;
const FFMPEG_TIMEOUT_MS = 45_000;
const NORMALIZE_TIMEOUT_MS = 60_000;
const FETCH_TIMEOUT_MS = 20_000;

export function formatCs(cs: number): string {
    const safe = Math.max(0, Math.round(cs));
    const totalSeconds = Math.floor(safe / 100);
    const centiseconds = safe % 100;
    const hours = Math.floor(totalSeconds / 3600);
    const mins = Math.floor((totalSeconds % 3600) / 60);
    const secs = totalSeconds % 60;

    if (hours > 0) {
        return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}`;
    }
    return `${mins}:${String(secs).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}`;
}

export function formatDurationSecondsCs(cs: number): string {
    return `${(Math.max(0, Math.round(cs)) / 100).toFixed(2)}s`;
}

export type ParseTimeResult =
    | { ok: true; cs: number }
    | { ok: false; error: string };

export function parseTimeToCs(raw: string, maxCs: number): ParseTimeResult {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) {
        return { ok: false, error: 'Time cannot be blank.' };
    }

    if (trimmed === 'end' || trimmed === 'max') {
        return { ok: true, cs: maxCs };
    }

    if (trimmed.startsWith('-')) {
        return { ok: false, error: 'Time cannot be negative.' };
    }

    let totalSeconds = Number.NaN;

    if (trimmed.includes(':')) {
        const parts = trimmed.split(':');
        if (parts.length < 2 || parts.length > 3) {
            return { ok: false, error: `Invalid time format: \`${raw}\`. Use \`SS.cc\` or \`M:SS.cc\`.` };
        }
        const nums = parts.map((p, idx) => {
            if (!p.trim()) return Number.NaN;
            if (idx === parts.length - 1) {
                return /^\d*(?:\.\d+)?$/.test(p.trim()) ? Number.parseFloat(p.trim()) : Number.NaN;
            }
            return /^\d+$/.test(p.trim()) ? Number.parseInt(p.trim(), 10) : Number.NaN;
        });
        if (nums.some((n) => !Number.isFinite(n) || n < 0)) {
            return { ok: false, error: `Invalid time format: \`${raw}\`. Use \`SS.cc\` or \`M:SS.cc\`.` };
        }
        if (nums.length === 2) {
            const [mins, secs] = nums;
            if (secs >= 60) {
                return { ok: false, error: `Seconds must be < 60 in \`M:SS.cc\` format (\`${raw}\`).` };
            }
            totalSeconds = mins * 60 + secs;
        } else {
            const [hrs, mins, secs] = nums;
            if (mins >= 60 || secs >= 60) {
                return { ok: false, error: `Minutes/seconds must be < 60 in \`H:MM:SS.cc\` format (\`${raw}\`).` };
            }
            totalSeconds = hrs * 3600 + mins * 60 + secs;
        }
    } else {
        const cleaned = trimmed.endsWith('s') ? trimmed.slice(0, -1).trim() : trimmed;
        if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(cleaned)) {
            return { ok: false, error: `Invalid time format: \`${raw}\`. Use \`4.25\` or \`1:05.50\`.` };
        }
        totalSeconds = Number.parseFloat(cleaned);
    }

    if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
        return { ok: false, error: `Invalid time value: \`${raw}\`.` };
    }

    const cs = Math.round(totalSeconds * 100);
    if (cs > maxCs) {
        return {
            ok: false,
            error: `Time \`${formatCs(cs)}\` exceeds source duration (\`${formatCs(maxCs)}\`).`,
        };
    }

    return { ok: true, cs };
}

export function clampBounds(
    startCs: number,
    endCs: number,
    totalDurationCs: number
): { startCs: number; endCs: number } {
    const safeTotal = Math.max(MIN_CLIP_DURATION_CS, Math.round(totalDurationCs));
    let s = Math.min(Math.max(0, Math.round(startCs)), Math.max(0, safeTotal - MIN_CLIP_DURATION_CS));
    let e = Math.min(Math.max(Math.round(endCs), MIN_CLIP_DURATION_CS), safeTotal);
    if (e - s < MIN_CLIP_DURATION_CS) {
        if (s + MIN_CLIP_DURATION_CS <= safeTotal) {
            e = s + MIN_CLIP_DURATION_CS;
        } else {
            s = Math.max(0, e - MIN_CLIP_DURATION_CS);
        }
    }
    return { startCs: s, endCs: e };
}

export function cleanClipName(raw: string, fallback = 'Audio Clip'): string {
    const cleaned = raw
        .replace(/\.[^/.]+$/, '')
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!cleaned) return fallback;
    if (UTIL.isInt(cleaned)) return `Clip ${cleaned}`;
    return cleaned.slice(0, 100);
}

function getAudioTmpDir(): string {
    return global.audio_dirs.get('tmp') ?? path.resolve('audio', 'tmp');
}

function isHttpUrl(rawUrl: string): boolean {
    try {
        const parsed = new URL(rawUrl);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export async function probeAudioDurationCs(
    filePath: string
): Promise<{ ok: true; durationCs: number } | { ok: false; error: string }> {
    try {
        const { stdout } = await execFileAsync(
            'ffprobe',
            [
                '-v',
                'error',
                '-select_streams',
                'a:0',
                '-show_entries',
                'stream=codec_type,duration',
                '-show_entries',
                'format=duration',
                '-of',
                'json',
                filePath,
            ],
            { timeout: FFPROBE_TIMEOUT_MS }
        );

        const parsed = JSON.parse(stdout) as {
            streams?: Array<{ codec_type?: string; duration?: string }>;
            format?: { duration?: string };
        };
        const stream = parsed.streams?.find((s) => s.codec_type === 'audio');
        if (!stream) {
            return { ok: false, error: 'That file does not contain an audio stream.' };
        }

        const rawDuration = parsed.format?.duration ?? stream.duration;
        const durationSec = rawDuration !== undefined ? Number.parseFloat(rawDuration) : Number.NaN;
        if (!Number.isFinite(durationSec) || durationSec <= 0) {
            return { ok: false, error: 'Could not determine audio duration.' };
        }

        const durationCs = Math.round(durationSec * 100);
        if (durationCs < MIN_CLIP_DURATION_CS) {
            return { ok: false, error: 'Audio is too short to clip (minimum 0.05s).' };
        }

        return { ok: true, durationCs };
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: `Failed to inspect audio file: ${msg}` };
    }
}

export type ClipLoadingStage = 'fetching_info' | 'downloading' | 'extracting' | 'probing';

export interface ClipLoadProgress {
    stage: ClipLoadingStage;
    title?: string;
    percent?: number | null;
    speed?: string | null;
    eta?: string | null;
    transferredBytes?: number | null;
    totalBytes?: number | null;
    detail?: string | null;
}

export type ClipProgressCallback = (progress: ClipLoadProgress) => void;

export function parseYtDlpProgressLine(line: string): Partial<ClipLoadProgress> | null {
    const trimmed = line.trim();
    if (!trimmed) return null;

    if (trimmed.startsWith('[download]')) {
        const pctMatch = trimmed.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
        if (!pctMatch) return null;

        const percent = Math.min(100, Math.max(0, Number.parseFloat(pctMatch[1])));
        const speedMatch = trimmed.match(/\bat\s+(\S+\/s|Unknown\s+B\/s)/i);
        const etaMatch = trimmed.match(/\bETA\s+(\S+)/i);
        const speed = speedMatch && !/unknown/i.test(speedMatch[1]) ? speedMatch[1] : null;
        const eta = etaMatch && !/unknown/i.test(etaMatch[1]) ? etaMatch[1] : null;

        return {
            stage: 'downloading',
            percent,
            speed,
            eta,
            detail: null,
        };
    }

    if (
        trimmed.startsWith('[ExtractAudio]') ||
        trimmed.startsWith('[ffmpeg]') ||
        trimmed.startsWith('[Fixup')
    ) {
        return {
            stage: 'extracting',
            percent: null,
            speed: null,
            eta: null,
            detail: 'Extracting & converting audio to MP3...',
        };
    }

    return null;
}

async function downloadUrlToFileWithLimit(
    url: string,
    destPath: string,
    maxBytes: number,
    onChunkProgress?: (transferredBytes: number, totalBytes: number | null) => void
): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
        const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!res.ok || !res.body) {
            await res.body?.cancel().catch(() => {});
            return { ok: false, error: `Failed to download source (HTTP ${res.status}).` };
        }

        let totalBytes: number | null = null;
        const contentLength = res.headers.get('content-length');
        if (contentLength) {
            const len = Number.parseInt(contentLength, 10);
            if (Number.isFinite(len) && len > 0) {
                totalBytes = len;
                if (len > maxBytes) {
                    await res.body.cancel().catch(() => {});
                    return {
                        ok: false,
                        error: `Source file is too large. Max input size is ${Math.round(maxBytes / 1_000_000)} MB.`,
                    };
                }
            }
        }

        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let total = 0;

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel().catch(() => {});
                return {
                    ok: false,
                    error: `Source file is too large. Max input size is ${Math.round(maxBytes / 1_000_000)} MB.`,
                };
            }
            chunks.push(value);
            onChunkProgress?.(total, totalBytes);
        }

        await fs.promises.writeFile(destPath, Buffer.concat(chunks, total));
        return { ok: true };
    } catch (err: unknown) {
        await safeUnlink(destPath);
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: `Failed to download file: ${msg}` };
    }
}

export interface PreparedClipSource {
    ok: true;
    sourceFilePath: string;
    sourceLabel: string;
    suggestedName: string;
    totalDurationCs: number;
}

export async function prepareSourceFromAttachment(
    attachment: { url: string; name: string },
    onProgress?: ClipProgressCallback
): Promise<PreparedClipSource | { ok: false; error: string }> {
    const tmpDir = getAudioTmpDir();
    await fs.promises.mkdir(tmpDir, { recursive: true });

    const ext = path.extname(attachment.name || '.mp3').replace(/\?.*$/, '').toLowerCase() || '.mp3';
    const token = crypto.randomBytes(10).toString('hex');
    const sourceFilePath = path.resolve(tmpDir, `clip_src_${token}${ext}`);
    const title = attachment.name || 'uploaded audio';

    onProgress?.({ stage: 'downloading', title, percent: 0, detail: 'Downloading attachment...' });

    const dl = await downloadUrlToFileWithLimit(
        attachment.url,
        sourceFilePath,
        MAX_SOURCE_FILE_BYTES,
        (transferredBytes, totalBytes) => {
            const percent =
                totalBytes && totalBytes > 0
                    ? Math.min(100, (transferredBytes / totalBytes) * 100)
                    : null;
            onProgress?.({
                stage: 'downloading',
                title,
                percent,
                transferredBytes,
                totalBytes,
            });
        }
    );
    if (!dl.ok) {
        await safeUnlink(sourceFilePath);
        return dl;
    }

    onProgress?.({ stage: 'probing', title, percent: null, detail: 'Analyzing audio duration...' });

    const probe = await probeAudioDurationCs(sourceFilePath);
    if (!probe.ok) {
        await safeUnlink(sourceFilePath);
        return probe;
    }

    if (probe.durationCs > MAX_SOURCE_DURATION_SEC * 100) {
        await safeUnlink(sourceFilePath);
        return {
            ok: false,
            error: `Audio is ${formatCs(probe.durationCs)} long. Max source length is 10:00.00.`,
        };
    }

    return {
        ok: true,
        sourceFilePath,
        sourceLabel: title,
        suggestedName: cleanClipName(title),
        totalDurationCs: probe.durationCs,
    };
}

function attachLineReader(
    stream: NodeJS.ReadableStream | null | undefined,
    onLine: (line: string) => void
): void {
    if (!stream) return;
    let buffer = '';
    stream.on('data', (chunk: Buffer | string) => {
        buffer += chunk.toString();
        const lines = buffer.split(/[\r\n]+/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
            onLine(line);
        }
    });
    stream.on('end', () => {
        if (buffer.trim()) {
            onLine(buffer);
        }
    });
}

export async function prepareSourceFromUrl(
    rawUrl: string,
    onProgress?: ClipProgressCallback
): Promise<PreparedClipSource | { ok: false; error: string }> {
    const url = rawUrl.trim();
    if (!isHttpUrl(url)) {
        return { ok: false, error: 'Please provide a valid HTTP/HTTPS URL.' };
    }

    const tmpDir = getAudioTmpDir();
    await fs.promises.mkdir(tmpDir, { recursive: true });

    const token = crypto.randomBytes(10).toString('hex');
    const ytdlPath = path.resolve(tmpDir, `clip_src_${token}.mp3`);

    // 1. Try youtube-dl-exec first (matches /download for YouTube & supported sites)
    try {
        onProgress?.({ stage: 'fetching_info', percent: null, detail: 'Fetching source info...' });
        const rawInfo = await youtubedl(url, { dumpSingleJson: true });
        if (typeof rawInfo !== 'string') {
            const info: Payload = rawInfo;
            if (info.duration && info.duration > MAX_SOURCE_DURATION_SEC) {
                return {
                    ok: false,
                    error: `Source is too long (${Math.round(info.duration)}s). Max source length is 10 minutes.`,
                };
            }

            const title = info.title || 'Downloaded Audio';
            onProgress?.({ stage: 'downloading', title, percent: 0, detail: 'Starting download...' });

            const flags = {
                extractAudio: true,
                audioFormat: 'mp3',
                output: ytdlPath,
                jsRuntimes: 'node',
                newline: true,
                progress: true,
            } as unknown as Parameters<typeof youtubedl.exec>[1];

            const subprocess = youtubedl.exec(url, flags);
            const handleLine = (line: string): void => {
                const parsed = parseYtDlpProgressLine(line);
                if (parsed) {
                    onProgress?.({
                        stage: parsed.stage ?? 'downloading',
                        title,
                        percent: parsed.percent,
                        speed: parsed.speed,
                        eta: parsed.eta,
                        detail: parsed.detail,
                    });
                }
            };
            attachLineReader(subprocess.stdout, handleLine);
            attachLineReader(subprocess.stderr, handleLine);

            const res = await subprocess;
            if (res.exitCode !== 0) {
                throw new Error(res.stderr || `yt-dlp exited with code ${res.exitCode}`);
            }

            onProgress?.({ stage: 'probing', title, percent: null, detail: 'Analyzing audio duration...' });

            const probe = await probeAudioDurationCs(ytdlPath);
            if (!probe.ok) {
                await safeUnlink(ytdlPath);
                return probe;
            }
            if (probe.durationCs > MAX_SOURCE_DURATION_SEC * 100) {
                await safeUnlink(ytdlPath);
                return {
                    ok: false,
                    error: `Audio is ${formatCs(probe.durationCs)} long. Max source length is 10:00.00.`,
                };
            }

            return {
                ok: true,
                sourceFilePath: ytdlPath,
                sourceLabel: title,
                suggestedName: cleanClipName(title),
                totalDurationCs: probe.durationCs,
            };
        }
    } catch {
        await safeUnlink(ytdlPath);
        // Fall through to direct HTTP download for raw audio/video URLs
    }

    // 2. Fallback: direct HTTP download
    let fallbackName = 'linked_audio.mp3';
    let ext = '.mp3';
    try {
        const pathname = new URL(url).pathname;
        const base = path.basename(decodeURIComponent(pathname));
        if (base && base !== '/') {
            fallbackName = base;
            ext = path.extname(base).toLowerCase() || '.mp3';
        }
    } catch {
        // Ignore
    }

    onProgress?.({
        stage: 'downloading',
        title: fallbackName,
        percent: 0,
        detail: 'Downloading direct media URL...',
    });

    const directPath = path.resolve(tmpDir, `clip_src_${token}${ext}`);
    const dl = await downloadUrlToFileWithLimit(
        url,
        directPath,
        MAX_SOURCE_FILE_BYTES,
        (transferredBytes, totalBytes) => {
            const percent =
                totalBytes && totalBytes > 0
                    ? Math.min(100, (transferredBytes / totalBytes) * 100)
                    : null;
            onProgress?.({
                stage: 'downloading',
                title: fallbackName,
                percent,
                transferredBytes,
                totalBytes,
            });
        }
    );
    if (!dl.ok) {
        await safeUnlink(directPath);
        return dl;
    }

    onProgress?.({
        stage: 'probing',
        title: fallbackName,
        percent: null,
        detail: 'Analyzing audio duration...',
    });

    const probe = await probeAudioDurationCs(directPath);
    if (!probe.ok) {
        await safeUnlink(directPath);
        return { ok: false, error: 'Could not read audio from that URL. Provide a YouTube/video link or direct audio file.' };
    }

    if (probe.durationCs > MAX_SOURCE_DURATION_SEC * 100) {
        await safeUnlink(directPath);
        return {
            ok: false,
            error: `Audio is ${formatCs(probe.durationCs)} long. Max source length is 10:00.00.`,
        };
    }

    return {
        ok: true,
        sourceFilePath: directPath,
        sourceLabel: fallbackName,
        suggestedName: cleanClipName(fallbackName),
        totalDurationCs: probe.durationCs,
    };
}

export async function trimAudioSegmentToMp3(
    sourcePath: string,
    startCs: number,
    endCs: number,
    outputPath: string
): Promise<{ ok: true; sizeBytes: number } | { ok: false; error: string }> {
    const startSec = (Math.max(0, startCs) / 100).toFixed(2);
    const durationSec = (Math.max(MIN_CLIP_DURATION_CS, endCs - startCs) / 100).toFixed(2);

    try {
        // Place -ss / -t AFTER -i for exact 0.01s sample-accurate trimming even on VBR MP3s
        await execFileAsync(
            'ffmpeg',
            [
                '-y',
                '-i',
                sourcePath,
                '-ss',
                startSec,
                '-t',
                durationSec,
                '-vn',
                '-sn',
                '-dn',
                '-c:a',
                'libmp3lame',
                '-q:a',
                '2',
                '-fflags',
                '+bitexact',
                outputPath,
            ],
            { timeout: FFMPEG_TIMEOUT_MS }
        );
        const stat = await fs.promises.stat(outputPath);
        return { ok: true, sizeBytes: stat.size };
    } catch (err: unknown) {
        await safeUnlink(outputPath);
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: `Failed to trim audio: ${msg}` };
    }
}

export async function playClipPreviewInVc(
    vc: VoiceBasedChannel,
    server: Server | undefined,
    sourcePath: string,
    startCs: number,
    endCs: number
): Promise<{ ok: true; preview: ActiveClipPreview } | { ok: false; error: string }> {
    const originStartCs = Math.max(0, Math.round(startCs));
    const startSec = (originStartCs / 100).toFixed(2);
    const durationSec = (Math.max(MIN_CLIP_DURATION_CS, endCs - originStartCs) / 100).toFixed(2);

    const connection = joinVoiceChannel({
        channelId: vc.id,
        guildId: vc.guild.id,
        adapterCreator: vc.guild.voiceAdapterCreator,
        selfDeaf: true,
    });

    const ffmpegProc = spawn(
        'ffmpeg',
        [
            '-v',
            'error',
            '-i',
            sourcePath,
            '-ss',
            startSec,
            '-t',
            durationSec,
            '-vn',
            '-sn',
            '-dn',
            '-f',
            's16le',
            '-ar',
            '48000',
            '-ac',
            '2',
            'pipe:1',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let active = true;
    let player: ReturnType<typeof createAudioPlayer> | null = null;
    let resource: ReturnType<typeof createAudioResource> | null = null;

    const cleanup = (keepConnection = false): void => {
        if (!active) return;
        active = false;

        if (player) {
            player.removeAllListeners();
            player.stop(true);
        }
        ffmpegProc.removeAllListeners('error');
        if (!ffmpegProc.killed && ffmpegProc.exitCode === null) {
            ffmpegProc.kill('SIGKILL');
        }
        if (!keepConnection && !server?.maintain_presence) {
            if (connection.state?.status !== VoiceConnectionStatus.Destroyed) {
                connection.destroy();
            }
        }
    };

    try {
        await entersState(connection, VoiceConnectionStatus.Ready, 5000);
        player = createAudioPlayer();
        resource = createAudioResource(ffmpegProc.stdout, {
            inputType: StreamType.Raw,
            inlineVolume: true,
        });
        resource.volume?.setVolume(server?.clip_volume ?? 0.5);

        connection.subscribe(player);
        player.play(resource);

        player.once(AudioPlayerStatus.Idle, () => cleanup(false));
        player.once('error', () => cleanup(false));
        ffmpegProc.once('error', () => cleanup(false));

        const preview: ActiveClipPreview = {
            originStartCs,
            isActive: () => active,
            getPositionCs: () => {
                const playedMs = resource?.playbackDuration ?? 0;
                return originStartCs + Math.round(playedMs / 10);
            },
            stop: (options) => cleanup(Boolean(options?.keepConnection)),
        };

        return { ok: true, preview };
    } catch (err: unknown) {
        cleanup(false);
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: `Failed to play preview in voice channel: ${msg}` };
    }
}

async function resolveFfmpegNormalizeBin(): Promise<string> {
    const candidates = [
        'ffmpeg-normalize',
        path.join(os.homedir(), '.local', 'bin', 'ffmpeg-normalize'),
        '/opt/venv/bin/ffmpeg-normalize',
    ];
    for (const candidate of candidates) {
        if (candidate === 'ffmpeg-normalize') return candidate;
        try {
            await fs.promises.access(candidate, fs.constants.X_OK);
            return candidate;
        } catch {
            // Try next
        }
    }
    return 'ffmpeg-normalize';
}

async function moveFileSafe(src: string, dest: string): Promise<void> {
    try {
        await fs.promises.rename(src, dest);
    } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'EXDEV') {
            await fs.promises.copyFile(src, dest);
            await safeUnlink(src);
            return;
        }
        throw err;
    }
}

export async function saveClipToLibrary(options: {
    sourceFilePath: string;
    startCs: number;
    endCs: number;
    clipName: string;
    userId: string;
}): Promise<
    | { ok: true; songId: number; name: string; durationSec: number }
    | { ok: false; error: string }
> {
    const name = options.clipName.trim();
    if (!name) {
        return { ok: false, error: 'Clip name cannot be blank.' };
    }
    if (UTIL.isInt(name)) {
        return { ok: false, error: 'Clip name cannot be an integer.' };
    }

    const existingByName = DAL.findSongByName(name);
    if (existingByName.err) {
        return { ok: false, error: 'Database error while checking clip name.' };
    }
    if (existingByName.song) {
        return {
            ok: false,
            error: `A song named **${name}** already exists. Rename the clip and try again.`,
        };
    }

    const tmpDir = getAudioTmpDir();
    const hashedDir = global.audio_dirs.get('hashed');
    const storedDir = global.audio_dirs.get('stored');
    if (!hashedDir || !storedDir) {
        return { ok: false, error: 'Audio directories are not configured.' };
    }

    await Promise.all([
        fs.promises.mkdir(tmpDir, { recursive: true }),
        fs.promises.mkdir(hashedDir, { recursive: true }),
        fs.promises.mkdir(storedDir, { recursive: true }),
    ]);

    const token = crypto.randomBytes(10).toString('hex');
    const trimmedPath = path.resolve(tmpDir, `clip_save_${token}.mp3`);

    const trimRes = await trimAudioSegmentToMp3(
        options.sourceFilePath,
        options.startCs,
        options.endCs,
        trimmedPath
    );
    if (!trimRes.ok) {
        return trimRes;
    }

    try {
        const bytes = await fs.promises.readFile(trimmedPath);
        const fileHash = md5(bytes);

        const existingByHash = DAL.findSongByHashId(fileHash);
        if (!existingByHash.err && existingByHash.song) {
            await safeUnlink(trimmedPath);
            return {
                ok: false,
                error: `That exact clip already exists as **${existingByHash.song.name}** (ID: ${existingByHash.song.song_id}).`,
            };
        }

        const hashedFilePath = path.resolve(hashedDir, `${fileHash}.mp3`);
        const safeName = sanitize(name) || 'clip';
        const storedFilePath = path.resolve(storedDir, `${safeName}-${fileHash}`);

        const normBin = await resolveFfmpegNormalizeBin();
        try {
            await execFileAsync(
                normBin,
                [
                    trimmedPath,
                    '-c:a',
                    'libmp3lame',
                    '-ofmt',
                    'mp3',
                    '-o',
                    hashedFilePath,
                    '-f',
                    '-t',
                    '-20',
                ],
                { timeout: NORMALIZE_TIMEOUT_MS }
            );
        } catch (err) {
            // Very short clips can cause EBU R128 loudnorm to fail; fall back to plain copy of trimmed MP3
            console.warn('ffmpeg-normalize failed for clip, falling back to direct MP3:', err);
            await fs.promises.copyFile(trimmedPath, hashedFilePath);
        }

        // Keep url = null so clipping multiple segments from the same video URL never hits UNIQUE(song.url)
        const ins = DAL.insertIntoSongs(fileHash, name, storedFilePath, null, options.userId);
        if (ins.err || !ins.info) {
            await safeUnlink(trimmedPath);
            await safeUnlink(hashedFilePath);
            return {
                ok: false,
                error: ins.err?.message.includes('UNIQUE')
                    ? `A song named **${name}** already exists.`
                    : 'Failed to save clip to the database.',
            };
        }

        const songId = Number(ins.info.lastInsertRowid);
        const durationSec = Math.max(1, Math.ceil((options.endCs - options.startCs) / 100));
        DAL.updateSong({
            song_id: songId,
            name,
            duration: durationSec,
        });

        await moveFileSafe(trimmedPath, storedFilePath);

        return { ok: true, songId, name, durationSec };
    } catch (err: unknown) {
        await safeUnlink(trimmedPath);
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: `Failed to save clip: ${msg}` };
    }
}
