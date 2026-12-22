import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
    APIInteractionGuildMember,
    GuildMember,
    Message,
    TextBasedChannel,
} from 'discord.js';
import imageType, { minimumBytes } from 'image-type';
import * as DAL from '../../../dal';
import * as UTIL from '../../../utils';
import type { CustomNodeJsGlobal } from '../../../types/CustomNodeJsGlobal';
import { normalizeTagName, validateTagName } from '../tag_commands';

declare const global: CustomNodeJsGlobal;

const execFileAsync = promisify(execFile);
const md5 = require('md5') as (message: string | Buffer) => string;

export const MAX_IMAGE_SIZE_MB = 8;
const MAX_IMAGE_SIZE_BYTES = MAX_IMAGE_SIZE_MB * 1_000_000;
export const MAX_VIDEO_INPUT_SIZE_MB = 25;
const MAX_VIDEO_INPUT_SIZE_BYTES = MAX_VIDEO_INPUT_SIZE_MB * 1_000_000;
export const MAX_VIDEO_DURATION_SEC = 15;
const FFMPEG_TIMEOUT_MS = 45_000;
const FFPROBE_TIMEOUT_MS = 15_000;
const MAX_HTML_BYTES = 256 * 1024;
const FETCH_USER_AGENT = 'Mozilla/5.0 (compatible; Discordbot/2.0)';
const FETCH_TIMEOUT_MS = 15_000;

export const GIF_CONVERSION_PRESETS: ReadonlyArray<{ maxWidth: number; fps: number }> = [
    { maxWidth: 500, fps: 15 },
    { maxWidth: 360, fps: 10 },
    { maxWidth: 280, fps: 8 },
];

const VIDEO_EXT_REGEX = /\.(mp4|webm|mov|mkv|m4v|avi|ogv)$/i;
const VIDEO_MIME_ALLOWLIST = new Set([
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'video/x-matroska',
    'video/x-m4v',
    'video/x-msvideo',
    'video/ogg',
]);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function skipGifSubBlocks(buf: Buffer, offset: number): number {
    let pos = offset;
    while (pos < buf.length) {
        const blockSize = buf[pos];
        pos += 1;
        if (blockSize === 0) {
            return pos;
        }
        if (pos + blockSize > buf.length) {
            return buf.length;
        }
        pos += blockSize;
    }
    return buf.length;
}

export function isAnimatedGif(buf: Buffer): boolean {
    // GIF header (6 bytes) + Logical Screen Descriptor (7 bytes)
    if (buf.length < 13) return false;
    const header = buf.toString('ascii', 0, 6);
    if (header !== 'GIF87a' && header !== 'GIF89a') return false;

    const packedFields = buf[10];
    let pos = 13;

    // Optional Global Color Table
    if ((packedFields & 0x80) !== 0) {
        const gctSize = 3 * (1 << ((packedFields & 0x07) + 1));
        pos += gctSize;
    }

    let frameCount = 0;
    while (pos < buf.length) {
        const introducer = buf[pos];
        pos += 1;

        if (introducer === 0x3b) {
            // Trailer
            break;
        }

        if (introducer === 0x21) {
            // Extension block: label byte + sub-blocks
            if (pos >= buf.length) break;
            pos += 1; // skip extension label
            pos = skipGifSubBlocks(buf, pos);
            continue;
        }

        if (introducer === 0x2c) {
            // Image Descriptor (9 bytes after introducer)
            if (pos + 9 > buf.length) break;
            const localPacked = buf[pos + 8];
            pos += 9;

            // Optional Local Color Table
            if ((localPacked & 0x80) !== 0) {
                const lctSize = 3 * (1 << ((localPacked & 0x07) + 1));
                pos += lctSize;
            }

            // LZW Minimum Code Size byte
            if (pos >= buf.length) break;
            pos += 1;

            frameCount += 1;
            if (frameCount >= 2) {
                return true;
            }

            pos = skipGifSubBlocks(buf, pos);
            continue;
        }

        // Unknown / corrupt byte: stop safely to avoid infinite loop.
        break;
    }

    return false;
}

export function isAnimatedWebp(buf: Buffer): boolean {
    if (buf.length < 12) return false;
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
        return false;
    }

    let pos = 12;
    while (pos + 8 <= buf.length) {
        const fourCC = buf.toString('ascii', pos, pos + 4);
        const chunkSize = buf.readUInt32LE(pos + 4);
        const dataStart = pos + 8;
        if (dataStart > buf.length) break;

        if (fourCC === 'VP8X' && chunkSize >= 1 && dataStart < buf.length) {
            const flags = buf[dataStart];
            if ((flags & 0x02) !== 0) {
                return true;
            }
        } else if (fourCC === 'ANIM') {
            return true;
        }

        const paddedSize = chunkSize + (chunkSize % 2);
        const nextPos = dataStart + paddedSize;
        if (nextPos <= pos) break;
        pos = nextPos;
    }

    return false;
}

export function isAnimatedPng(buf: Buffer): boolean {
    if (buf.length < 8) return false;
    if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return false;

    let pos = 8;
    while (pos + 12 <= buf.length) {
        const length = buf.readUInt32BE(pos);
        const type = buf.toString('ascii', pos + 4, pos + 8);
        const dataStart = pos + 8;

        if (type === 'acTL' && length >= 4 && dataStart + 4 <= buf.length) {
            const numFrames = buf.readUInt32BE(dataStart);
            return numFrames >= 2;
        }

        if (type === 'IDAT' || type === 'IEND') {
            return false;
        }

        const nextPos = dataStart + length + 4; // payload + CRC
        if (nextPos <= pos || nextPos > buf.length) break;
        pos = nextPos;
    }

    return false;
}

export function isAnimatedImageBuffer(buf: Buffer, ext: string): boolean {
    switch (ext.toLowerCase().replace(/^\./, '')) {
        case 'gif':
            return isAnimatedGif(buf);
        case 'webp':
            return isAnimatedWebp(buf);
        case 'png':
        case 'apng':
            return isAnimatedPng(buf);
        default:
            return false;
    }
}

export function canDeleteImage(
    member: GuildMember | APIInteractionGuildMember | null | undefined,
    userId: string,
    image: Pick<DAL.ImageRecord, 'added_by'> | Pick<DAL.ImageWithMeta, 'added_by'>
): boolean {
    if (UTIL.isAdmin(member)) {
        return true;
    }
    return String(image.added_by) === String(userId);
}

export interface ResolvedTagInputs {
    existingTags: DAL.Tag[];
    newTagToCreate: { name: string; description: string | null } | null;
}

export type ResolveTagInputsResult =
    | { ok: true; value: ResolvedTagInputs }
    | { ok: false; error: string };

export function parseCsvTags(csv?: string | null): string[] {
    if (!csv) return [];
    return csv
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
}

export function resolveTagInputs(options: {
    selectedTagNames?: readonly string[];
    typedTagsCsv?: string | null;
    newTagName?: string | null;
    newTagDescription?: string | null;
    reservedNames: ReadonlySet<string>;
    requireAtLeastOne?: boolean;
}): ResolveTagInputsResult {
    const requireAtLeastOne = options.requireAtLeastOne ?? true;

    const existingNameMap = new Map<string, string>();
    for (const raw of [...(options.selectedTagNames ?? []), ...parseCsvTags(options.typedTagsCsv)]) {
        const key = normalizeTagName(raw);
        if (key && !existingNameMap.has(key)) {
            existingNameMap.set(key, raw.trim());
        }
    }

    const rawNewTag = options.newTagName?.trim() ?? '';
    let newTagToCreate: { name: string; description: string | null } | null = null;

    if (rawNewTag) {
        const validation = validateTagName(rawNewTag, options.reservedNames);
        if (!validation.ok) {
            return { ok: false, error: validation.error };
        }
        const existingCheck = DAL.findTagByName(validation.name);
        if (existingCheck.err) {
            return { ok: false, error: 'Database error while checking tag name.' };
        }
        if (existingCheck.tag) {
            if (!existingNameMap.has(validation.name)) {
                existingNameMap.set(validation.name, existingCheck.tag.name);
            }
        } else {
            const desc = options.newTagDescription?.trim() || null;
            newTagToCreate = {
                name: validation.name,
                description: desc && desc.length > 100 ? desc.slice(0, 100) : desc,
            };
        }
    }

    const existingNames = [...existingNameMap.values()];
    let existingTags: DAL.Tag[] = [];

    if (existingNames.length > 0) {
        const lookup = DAL.findTagsByNames(existingNames);
        if (lookup.err || !lookup.tags) {
            return { ok: false, error: 'Database error while verifying tags.' };
        }
        const foundSet = new Set(lookup.tags.map((t) => normalizeTagName(t.name)));
        const missing = existingNames.filter((n) => !foundSet.has(normalizeTagName(n)));
        if (missing.length > 0) {
            return {
                ok: false,
                error: `Unknown tag(s): ${missing.map((m) => `\`${m}\``).join(', ')}. Use the "New Tag" field to create one.`,
            };
        }
        existingTags = lookup.tags;
    }

    if (requireAtLeastOne && existingTags.length === 0 && !newTagToCreate) {
        return {
            ok: false,
            error: 'Pick or type at least one existing tag, or enter a new tag name.',
        };
    }

    return {
        ok: true,
        value: {
            existingTags,
            newTagToCreate,
        },
    };
}

function getTagCountMap(): Map<number, number> {
    const map = new Map<number, number>();
    const res = DAL.getAllTagsWithCounts();
    if (!res.err && res.tags) {
        for (const t of res.tags) {
            map.set(t.tag_id, t.image_count);
        }
    }
    return map;
}

function ensureNewTagCreated(
    newTagToCreate: { name: string; description: string | null } | null
): { ok: true; tag: DAL.Tag | null; created: boolean } | { ok: false; error: string } {
    if (!newTagToCreate) {
        return { ok: true, tag: null, created: false };
    }

    const created = DAL.createTag(newTagToCreate.name, newTagToCreate.description);
    if (created.err) {
        if (created.err.message.includes('UNIQUE')) {
            const existing = DAL.findTagByName(newTagToCreate.name);
            if (!existing.err && existing.tag) {
                return { ok: true, tag: existing.tag, created: false };
            }
        }
        return { ok: false, error: `Failed to create tag \`${newTagToCreate.name}\`.` };
    }

    const fetched = DAL.findTagById(Number(created.info?.lastInsertRowid));
    if (fetched.err || !fetched.tag) {
        const byName = DAL.findTagByName(newTagToCreate.name);
        if (byName.err || !byName.tag) {
            return { ok: false, error: `Created tag \`${newTagToCreate.name}\` but could not load it.` };
        }
        return { ok: true, tag: byName.tag, created: true };
    }

    return { ok: true, tag: fetched.tag, created: true };
}

async function moveFileSafe(src: string, dest: string): Promise<void> {
    try {
        await fs.promises.rename(src, dest);
    } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'EXDEV') {
            await fs.promises.copyFile(src, dest);
            await fs.promises.unlink(src).catch(() => {});
            return;
        }
        throw err;
    }
}

export function isVideoBuffer(buf: Buffer, contentType?: string, urlOrName?: string): boolean {
    if (buf.length >= 8 && buf.toString('ascii', 4, 8) === 'ftyp') {
        return true; // MP4 / MOV / M4V
    }
    if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
        return true; // WebM / MKV (EBML)
    }
    if (
        buf.length >= 12 &&
        buf.toString('ascii', 0, 4) === 'RIFF' &&
        buf.toString('ascii', 8, 12) === 'AVI '
    ) {
        return true; // AVI
    }
    if (buf.length >= 4 && buf.toString('ascii', 0, 4) === 'OggS') {
        return true; // Ogg video candidate (ffprobe will verify video stream)
    }
    if (contentType && contentType.toLowerCase().startsWith('video/')) {
        return true;
    }
    if (urlOrName) {
        try {
            const pathname = new URL(urlOrName).pathname;
            if (VIDEO_EXT_REGEX.test(pathname)) return true;
        } catch {
            if (VIDEO_EXT_REGEX.test(urlOrName)) return true;
        }
    }
    return false;
}

export type ProbeVideoResult =
    | { ok: true; durationSec: number; width: number; height: number }
    | { ok: false; reason: 'not_video' | 'too_long' | 'probe_error'; error: string };

export async function probeVideoFile(filePath: string): Promise<ProbeVideoResult> {
    try {
        const { stdout } = await execFileAsync(
            'ffprobe',
            [
                '-v',
                'error',
                '-select_streams',
                'v:0',
                '-show_entries',
                'stream=codec_type,width,height,duration',
                '-show_entries',
                'format=duration',
                '-of',
                'json',
                filePath,
            ],
            { timeout: FFPROBE_TIMEOUT_MS }
        );

        const parsed = JSON.parse(stdout) as {
            streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string }>;
            format?: { duration?: string };
        };
        const stream = parsed.streams?.find((s) => s.codec_type === 'video');
        if (!stream) {
            return {
                ok: false,
                reason: 'not_video',
                error: 'That file does not contain a video stream.',
            };
        }

        const rawDuration = parsed.format?.duration ?? stream.duration;
        const durationSec = rawDuration !== undefined ? Number.parseFloat(rawDuration) : Number.NaN;
        if (!Number.isFinite(durationSec) || durationSec <= 0) {
            return {
                ok: false,
                reason: 'not_video',
                error: 'Could not determine video duration.',
            };
        }

        if (durationSec > MAX_VIDEO_DURATION_SEC) {
            return {
                ok: false,
                reason: 'too_long',
                error: `Video is ${durationSec.toFixed(1)}s long. Max video duration is ${MAX_VIDEO_DURATION_SEC} seconds.`,
            };
        }

        return {
            ok: true,
            durationSec,
            width: Number(stream.width) || 0,
            height: Number(stream.height) || 0,
        };
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
            ok: false,
            reason: 'probe_error',
            error: `Failed to inspect video: ${msg}`,
        };
    }
}

export async function convertVideoBufferToGif(
    videoBytes: Buffer,
    extHint = '.mp4'
): Promise<
    | { ok: true; gifBytes: Buffer; preset: { maxWidth: number; fps: number } }
    | { ok: false; error: string }
> {
    const tmpDir = global.image_dirs.get('tmp') ?? path.resolve('images', 'tmp');
    await fs.promises.mkdir(tmpDir, { recursive: true });

    const safeExt = VIDEO_EXT_REGEX.test(extHint) ? extHint.toLowerCase() : '.mp4';
    const token = crypto.randomBytes(12).toString('hex');
    const inputPath = path.resolve(tmpDir, `vid_${token}${safeExt}`);
    const outputPath = path.resolve(tmpDir, `vid_${token}.gif`);

    try {
        await fs.promises.writeFile(inputPath, videoBytes);

        for (const preset of GIF_CONVERSION_PRESETS) {
            const filter = `fps=${preset.fps},scale='min(${preset.maxWidth},iw)':-1:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=5`;

            await execFileAsync(
                'ffmpeg',
                [
                    '-y',
                    '-i',
                    inputPath,
                    '-an',
                    '-sn',
                    '-dn',
                    '-vf',
                    filter,
                    '-loop',
                    '0',
                    '-threads',
                    '2',
                    '-fflags',
                    '+bitexact',
                    outputPath,
                ],
                { timeout: FFMPEG_TIMEOUT_MS }
            );

            const stat = await fs.promises.stat(outputPath);
            if (stat.size <= MAX_IMAGE_SIZE_BYTES) {
                const gifBytes = await fs.promises.readFile(outputPath);
                return { ok: true, gifBytes, preset };
            }
        }

        return {
            ok: false,
            error: `Converted GIF exceeded Discord's ${MAX_IMAGE_SIZE_MB} MB limit. Try a shorter video.`,
        };
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
            ok: false,
            error: `Failed to convert video to GIF: ${msg}`,
        };
    } finally {
        await fs.promises.unlink(inputPath).catch(() => {});
        await fs.promises.unlink(outputPath).catch(() => {});
    }
}

export interface IngestImageResult {
    ok: true;
    image: DAL.ImageRecord;
    isDuplicate: boolean;
    convertedFromVideo: boolean;
    appliedTagNames: string[];
    createdTagName: string | null;
    activatedTags: string[];
    needsCommandSync: boolean;
}

export interface MessageMediaCandidate {
    url: string;
    filename: string;
    source: 'attachment' | 'embed' | 'content';
}

function filenameFromUrl(rawUrl: string, fallback = 'linked_image.gif'): string {
    try {
        const parsed = new URL(rawUrl);
        const base = path.basename(decodeURIComponent(parsed.pathname));
        if (base && base !== '/' && base.length <= 120) {
            return base;
        }
    } catch {
        // Ignore malformed URL
    }
    return fallback;
}

function isHttpUrl(rawUrl: string): boolean {
    try {
        const parsed = new URL(rawUrl);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

function decodeHtmlEntities(input: string): string {
    return input
        .replace(/&amp;/gi, '&')
        .replace(/&#x2f;/gi, '/')
        .replace(/&#38;/gi, '&')
        .replace(/&quot;/gi, '"');
}

export function extractImageUrlFromHtml(html: string, baseUrl: string): string | null {
    const candidates: string[] = [];
    const targetKeys = new Set(['og:image:secure_url', 'og:image', 'twitter:image']);
    const metaTagRegex = /<meta\b[^>]*>/gi;

    let match: RegExpExecArray | null;
    while ((match = metaTagRegex.exec(html)) !== null) {
        const tag = match[0];
        const keyMatch = tag.match(/\b(?:property|name)\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
        const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
        const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? '').trim().toLowerCase();
        const rawContent = (contentMatch?.[1] ?? contentMatch?.[2] ?? '').trim();

        if (!targetKeys.has(key) || !rawContent) continue;

        const decoded = decodeHtmlEntities(rawContent);
        try {
            const resolved = new URL(decoded, baseUrl).toString();
            if (isHttpUrl(resolved) && !candidates.includes(resolved)) {
                candidates.push(resolved);
            }
        } catch {
            // Skip invalid URLs
        }
    }

    // Prefer animated-capable extensions when multiple meta tags exist
    const preferred = candidates.find((u) => {
        try {
            return /\.(gif|webp|apng)$/i.test(new URL(u).pathname);
        } catch {
            return false;
        }
    });
    if (preferred) return preferred;

    // Fallback scan for direct Tenor / Giphy media GIF URLs
    const hostGifMatch = html.match(
        /https:\/\/media\d*\.(?:tenor|giphy)\.com\/[^\s"'<>\\]+\.gif(?:\?[^\s"'<>\\]*)?/i
    );
    if (hostGifMatch) {
        return decodeHtmlEntities(hostGifMatch[0]);
    }

    return candidates[0] ?? null;
}

export function extractMessageMediaCandidates(message: Pick<Message, 'attachments' | 'embeds' | 'content'>): MessageMediaCandidate[] {
    const seen = new Set<string>();
    const results: MessageMediaCandidate[] = [];

    const add = (
        rawUrl: string | null | undefined,
        source: MessageMediaCandidate['source'],
        filename?: string | null
    ): void => {
        if (!rawUrl) return;
        const url = rawUrl.trim();
        if (!isHttpUrl(url) || seen.has(url)) return;
        seen.add(url);
        results.push({
            url,
            filename: filename?.trim() || filenameFromUrl(url),
            source,
        });
    };

    // 1. Direct message attachments (skip obviously non-image/non-video MIME types)
    for (const att of message.attachments.values()) {
        const mime = att.contentType?.toLowerCase();
        if (mime && !mime.startsWith('image/') && !mime.startsWith('video/')) {
            continue;
        }
        add(att.url, 'attachment', att.name);
    }

    // 2. Embeds rendered by Discord for pasted links (images, videos, Tenor/Giphy/Imgur gifv, etc.)
    for (const embed of message.embeds) {
        add(embed.image?.url, 'embed');
        add(embed.image?.proxyURL, 'embed');

        const embedType = embed.data?.type;
        if (embedType === 'gifv') {
            // For gifv embeds (Tenor/Giphy/Imgur): prefer native GIF via embed.url first,
            // then fall back to embed.video (MP4), and only lastly static thumbnail.
            add(embed.url, 'embed');
            add(embed.video?.url, 'embed');
            add(embed.video?.proxyURL, 'embed');
            add(embed.thumbnail?.url, 'embed');
            add(embed.thumbnail?.proxyURL, 'embed');
        } else {
            add(embed.video?.url, 'embed');
            add(embed.video?.proxyURL, 'embed');
            add(embed.thumbnail?.url, 'embed');
            add(embed.thumbnail?.proxyURL, 'embed');
            add(embed.url, 'embed');
        }
    }

    // 3. Raw URLs pasted in message content
    if (message.content) {
        const urlRegex = /https?:\/\/[^\s<>()]+/gi;
        let match: RegExpExecArray | null;
        while ((match = urlRegex.exec(message.content)) !== null) {
            const cleaned = match[0].replace(/[.,!?)>\]]+$/, '');
            add(cleaned, 'content');
        }
    }

    return results;
}

async function readResponseBytesWithLimit(
    response: Response,
    maxBytes: number
): Promise<{ ok: true; bytes: Buffer } | { ok: false; tooLarge: true }> {
    const contentLength = response.headers.get('content-length');
    if (contentLength) {
        const parsedLen = Number.parseInt(contentLength, 10);
        if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
            await response.body?.cancel().catch(() => {});
            return { ok: false, tooLarge: true };
        }
    }

    if (!response.body) {
        return { ok: true, bytes: Buffer.alloc(0) };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            return { ok: false, tooLarge: true };
        }
        chunks.push(value);
    }

    return { ok: true, bytes: Buffer.concat(chunks, total) };
}

async function readHtmlPrefix(response: Response, maxBytes = MAX_HTML_BYTES): Promise<string> {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;

    while (total < maxBytes) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        const remaining = maxBytes - total;
        if (value.byteLength > remaining) {
            chunks.push(value.subarray(0, remaining));
            total += remaining;
            await reader.cancel().catch(() => {});
            break;
        }
        chunks.push(value);
        total += value.byteLength;
    }

    return Buffer.concat(chunks, total).toString('utf8');
}

function buildGifvReplacementUrl(rawUrl: string): string | null {
    try {
        const parsed = new URL(rawUrl);
        if (/\.gifv$/i.test(parsed.pathname)) {
            parsed.pathname = parsed.pathname.replace(/\.gifv$/i, '.gif');
            return parsed.toString();
        }
    } catch {
        // Ignore
    }
    return null;
}

export type InspectMediaFailureReason =
    | 'invalid_url'
    | 'fetch_error'
    | 'too_large'
    | 'too_long'
    | 'not_image'
    | 'not_animated'
    | 'db_error';

export type InspectMediaResult =
    | {
          ok: true;
          existingImage: DAL.ImageRecord;
          mediaKind: 'image' | 'video';
          resolvedUrl: string;
          filename: string;
          fileHash: string;
          ext: string;
      }
    | {
          ok: true;
          existingImage: null;
          mediaKind: 'image';
          resolvedUrl: string;
          filename: string;
          fileHash: string;
          ext: string;
          fileBytes: Buffer;
      }
    | {
          ok: true;
          existingImage: null;
          mediaKind: 'video';
          resolvedUrl: string;
          filename: string;
          fileHash: string;
          ext: string;
          fileBytes: Buffer;
          durationSec: number;
      }
    | {
          ok: false;
          reason: InspectMediaFailureReason;
          error: string;
      };

async function fetchMediaUrl(url: string): Promise<Response> {
    return fetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { 'User-Agent': FETCH_USER_AGENT },
    });
}

export async function fetchAndInspectMediaUrl(
    rawUrl: string,
    fallbackFilename?: string
): Promise<InspectMediaResult> {
    const trimmedUrl = rawUrl.trim();
    if (!isHttpUrl(trimmedUrl)) {
        return {
            ok: false,
            reason: 'invalid_url',
            error: 'Please provide a valid HTTP/HTTPS image URL.',
        };
    }

    try {
        let resolvedUrl = trimmedUrl;
        let response: Response | null = null;

        // If URL ends with .gifv (e.g. Imgur), try direct .gif first
        const gifReplacement = buildGifvReplacementUrl(trimmedUrl);
        if (gifReplacement) {
            try {
                const candidateResp = await fetchMediaUrl(gifReplacement);
                if (candidateResp.ok) {
                    response = candidateResp;
                    resolvedUrl = gifReplacement;
                } else {
                    await candidateResp.body?.cancel().catch(() => {});
                }
            } catch {
                // Fall back to original URL
            }
        }

        if (!response) {
            response = await fetchMediaUrl(resolvedUrl);
        }

        if (!response.ok) {
            await response.body?.cancel().catch(() => {});
            return {
                ok: false,
                reason: 'fetch_error',
                error: `Failed to download image (HTTP ${response.status}).`,
            };
        }

        // Handle HTML pages (Tenor / Giphy / Imgur viewer pages) with 1 hop of og:image resolution
        let contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
        if (contentType.includes('text/html')) {
            const html = await readHtmlPrefix(response);
            const extractedUrl = extractImageUrlFromHtml(html, response.url || resolvedUrl);
            if (!extractedUrl) {
                return {
                    ok: false,
                    reason: 'not_image',
                    error: 'That link does not point to a supported image or video.',
                };
            }

            resolvedUrl = extractedUrl;
            response = await fetchMediaUrl(resolvedUrl);
            if (!response.ok) {
                await response.body?.cancel().catch(() => {});
                return {
                    ok: false,
                    reason: 'fetch_error',
                    error: `Failed to download resolved media (HTTP ${response.status}).`,
                };
            }
            contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
        }

        const isDeclaredImage = contentType.startsWith('image/');
        const streamLimitBytes = isDeclaredImage
            ? MAX_IMAGE_SIZE_BYTES
            : MAX_VIDEO_INPUT_SIZE_BYTES;
        const readRes = await readResponseBytesWithLimit(response, streamLimitBytes);
        if (!readRes.ok) {
            return {
                ok: false,
                reason: 'too_large',
                error: isDeclaredImage
                    ? `Image is too large. Max size is ${MAX_IMAGE_SIZE_MB} MB.`
                    : `Video is too large. Max input video size is ${MAX_VIDEO_INPUT_SIZE_MB} MB.`,
            };
        }

        const fileBytes = readRes.bytes;
        const detected = await imageType(fileBytes.subarray(0, minimumBytes));

        if (detected && detected.mime.startsWith('image/')) {
            if (fileBytes.length > MAX_IMAGE_SIZE_BYTES) {
                return {
                    ok: false,
                    reason: 'too_large',
                    error: `Image is too large. Max size is ${MAX_IMAGE_SIZE_MB} MB.`,
                };
            }

            const ext = String(detected.ext) === 'apng' ? '.png' : `.${detected.ext}`;
            const fileHash = md5(fileBytes);
            const filename =
                fallbackFilename?.trim() ||
                filenameFromUrl(resolvedUrl, `${fileHash.slice(0, 8)}${ext}`);

            // Always check DB by content hash BEFORE animation check so already-stored images
            // (including older static ones) can still be managed by right-click.
            const existingImgRes = DAL.findImageByHashId(fileHash);
            if (existingImgRes.err) {
                return {
                    ok: false,
                    reason: 'db_error',
                    error: 'Database error while checking for existing images.',
                };
            }
            if (existingImgRes.image) {
                return {
                    ok: true,
                    existingImage: existingImgRes.image,
                    mediaKind: 'image',
                    resolvedUrl,
                    filename,
                    fileHash,
                    ext: existingImgRes.image.extension,
                };
            }

            if (!isAnimatedImageBuffer(fileBytes, detected.ext)) {
                return {
                    ok: false,
                    reason: 'not_animated',
                    error: 'Only animated images (animated GIF, WebP, APNG) or short videos (≤ 15s) are accepted.',
                };
            }

            return {
                ok: true,
                existingImage: null,
                mediaKind: 'image',
                resolvedUrl,
                filename,
                fileHash,
                ext,
                fileBytes,
            };
        }

        if (isVideoBuffer(fileBytes, contentType, resolvedUrl)) {
            const videoHash = md5(fileBytes);
            const guessedExt = path.extname(filenameFromUrl(resolvedUrl, 'video.mp4')) || '.mp4';
            const filename =
                fallbackFilename?.trim() ||
                filenameFromUrl(resolvedUrl, `${videoHash.slice(0, 8)}${guessedExt}`);

            // Check source_hash first so repeat right-clicks on imported videos are instant
            const existingBySource = DAL.findImageBySourceHash(videoHash);
            if (existingBySource.err) {
                return {
                    ok: false,
                    reason: 'db_error',
                    error: 'Database error while checking for existing images.',
                };
            }
            if (existingBySource.image) {
                return {
                    ok: true,
                    existingImage: existingBySource.image,
                    mediaKind: 'video',
                    resolvedUrl,
                    filename,
                    fileHash: existingBySource.image.hash_id,
                    ext: existingBySource.image.extension,
                };
            }

            const tmpDir = global.image_dirs.get('tmp') ?? path.resolve('images', 'tmp');
            await fs.promises.mkdir(tmpDir, { recursive: true });
            const safeExt = VIDEO_EXT_REGEX.test(guessedExt) ? guessedExt.toLowerCase() : '.mp4';
            const probePath = path.resolve(
                tmpDir,
                `probe_${crypto.randomBytes(12).toString('hex')}${safeExt}`
            );

            try {
                await fs.promises.writeFile(probePath, fileBytes);
                const probe = await probeVideoFile(probePath);
                if (!probe.ok) {
                    return {
                        ok: false,
                        reason: probe.reason === 'too_long' ? 'too_long' : 'not_image',
                        error: probe.error,
                    };
                }

                return {
                    ok: true,
                    existingImage: null,
                    mediaKind: 'video',
                    resolvedUrl,
                    filename,
                    fileHash: videoHash,
                    ext: safeExt,
                    fileBytes,
                    durationSec: probe.durationSec,
                };
            } finally {
                await fs.promises.unlink(probePath).catch(() => {});
            }
        }

        return {
            ok: false,
            reason: 'not_image',
            error: 'That link does not point to a supported animated image or video.',
        };
    } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
            ok: false,
            reason: 'fetch_error',
            error: `Failed to fetch or inspect media: ${msg}`,
        };
    }
}

export async function downloadAndIngestImage(options: {
    url: string;
    resolvedTags: ResolvedTagInputs;
    userId: string;
}): Promise<IngestImageResult | { ok: false; error: string }> {
    const inspected = await fetchAndInspectMediaUrl(options.url);
    if (!inspected.ok) {
        return { ok: false, error: inspected.error };
    }

    const hashedDir = global.image_dirs.get('hashed') ?? path.resolve('images', 'hashed');
    await fs.promises.mkdir(hashedDir, { recursive: true });

    let image: DAL.ImageRecord;
    let isDuplicate = false;
    let convertedFromVideo = false;

    if (inspected.existingImage) {
        image = inspected.existingImage;
        isDuplicate = true;
    } else {
        let finalBytes: Buffer = inspected.fileBytes;
        let finalExt: string = inspected.ext;
        let finalHash: string = inspected.fileHash;
        let sourceHash: string | null = null;

        if (inspected.mediaKind === 'video') {
            const converted = await convertVideoBufferToGif(inspected.fileBytes, inspected.ext);
            if (!converted.ok) {
                return { ok: false, error: converted.error };
            }
            finalBytes = converted.gifBytes;
            finalExt = '.gif';
            finalHash = md5(finalBytes);
            sourceHash = inspected.fileHash;
            convertedFromVideo = true;

            const existingGifRes = DAL.findImageByHashId(finalHash);
            if (!existingGifRes.err && existingGifRes.image) {
                image = existingGifRes.image;
                isDuplicate = true;
            } else {
                const hashedPath = path.resolve(hashedDir, `${finalHash}${finalExt}`);
                const tmpPath = path.resolve(
                    hashedDir,
                    `.tmp_${crypto.randomBytes(8).toString('hex')}${finalExt}`
                );
                try {
                    await fs.promises.writeFile(tmpPath, finalBytes);
                    const insertRes = DAL.insertIntoImages(
                        finalHash,
                        finalExt,
                        options.userId,
                        sourceHash
                    );
                    if (insertRes.err || !insertRes.info) {
                        await fs.promises.unlink(tmpPath).catch(() => {});
                        return { ok: false, error: 'Failed to save image metadata to the database.' };
                    }
                    await moveFileSafe(tmpPath, hashedPath);
                    image = {
                        image_id: Number(insertRes.info.lastInsertRowid),
                        hash_id: finalHash,
                        extension: finalExt,
                        added_by: options.userId,
                        source_hash: sourceHash,
                    };
                } catch (err: unknown) {
                    await fs.promises.unlink(tmpPath).catch(() => {});
                    const msg = err instanceof Error ? err.message : String(err);
                    return { ok: false, error: `Failed to save converted GIF: ${msg}` };
                }
            }
        } else {
            const hashedPath = path.resolve(hashedDir, `${finalHash}${finalExt}`);
            const tmpPath = path.resolve(
                hashedDir,
                `.tmp_${crypto.randomBytes(8).toString('hex')}${finalExt}`
            );

            try {
                await fs.promises.writeFile(tmpPath, finalBytes);
                const insertRes = DAL.insertIntoImages(finalHash, finalExt, options.userId, null);
                if (insertRes.err || !insertRes.info) {
                    await fs.promises.unlink(tmpPath).catch(() => {});
                    return { ok: false, error: 'Failed to save image metadata to the database.' };
                }
                await moveFileSafe(tmpPath, hashedPath);
                image = {
                    image_id: Number(insertRes.info.lastInsertRowid),
                    hash_id: finalHash,
                    extension: finalExt,
                    added_by: options.userId,
                    source_hash: null,
                };
            } catch (err: unknown) {
                await fs.promises.unlink(tmpPath).catch(() => {});
                const msg = err instanceof Error ? err.message : String(err);
                return { ok: false, error: `Failed to save image file: ${msg}` };
            }
        }
    }

    const countBefore = getTagCountMap();
    const createdTagRes = ensureNewTagCreated(options.resolvedTags.newTagToCreate);
    if (!createdTagRes.ok) {
        return createdTagRes;
    }

    const allTargetTags: DAL.Tag[] = [...options.resolvedTags.existingTags];
    if (createdTagRes.tag && !allTargetTags.some((t) => t.tag_id === createdTagRes.tag!.tag_id)) {
        allTargetTags.push(createdTagRes.tag);
    }

    if (allTargetTags.length > 0) {
        const linkRes = DAL.insertIntoImageTag(
            [image.image_id],
            allTargetTags.map((t) => t.tag_id)
        );
        if (linkRes.err) {
            return { ok: false, error: 'Image saved, but failed to attach tags.' };
        }
    }

    const activatedTags = allTargetTags
        .filter((t) => (countBefore.get(t.tag_id) ?? 0) === 0)
        .map((t) => t.name);

    return {
        ok: true,
        image,
        isDuplicate,
        convertedFromVideo,
        appliedTagNames: allTargetTags.map((t) => t.name),
        createdTagName: createdTagRes.created ? createdTagRes.tag?.name ?? null : null,
        activatedTags,
        needsCommandSync: activatedTags.length > 0,
    };
}

export interface TagMutationResult {
    ok: true;
    appliedTagNames: string[];
    createdTagName: string | null;
    activatedTags: string[];
    deactivatedTags: string[];
    needsCommandSync: boolean;
}

export function applyAddTagsToImage(
    imageId: number,
    resolvedTags: ResolvedTagInputs
): TagMutationResult | { ok: false; error: string } {
    const countBefore = getTagCountMap();
    const createdTagRes = ensureNewTagCreated(resolvedTags.newTagToCreate);
    if (!createdTagRes.ok) {
        return createdTagRes;
    }

    const targets: DAL.Tag[] = [...resolvedTags.existingTags];
    if (createdTagRes.tag && !targets.some((t) => t.tag_id === createdTagRes.tag!.tag_id)) {
        targets.push(createdTagRes.tag);
    }

    if (targets.length === 0) {
        return { ok: false, error: 'No tags specified to add.' };
    }

    const res = DAL.insertIntoImageTag(
        [imageId],
        targets.map((t) => t.tag_id)
    );
    if (res.err) {
        return { ok: false, error: 'Failed to attach tags to image.' };
    }

    const activatedTags = targets
        .filter((t) => (countBefore.get(t.tag_id) ?? 0) === 0)
        .map((t) => t.name);

    return {
        ok: true,
        appliedTagNames: targets.map((t) => t.name),
        createdTagName: createdTagRes.created ? createdTagRes.tag?.name ?? null : null,
        activatedTags,
        deactivatedTags: [],
        needsCommandSync: activatedTags.length > 0,
    };
}

export function applyRetagImage(
    imageId: number,
    resolvedTags: ResolvedTagInputs
): TagMutationResult | { ok: false; error: string } {
    const oldTagsRes = DAL.getTagsForImage(imageId);
    if (oldTagsRes.err || !oldTagsRes.tags) {
        return { ok: false, error: 'Failed to read current tags for this image.' };
    }

    const countBefore = getTagCountMap();
    const createdTagRes = ensureNewTagCreated(resolvedTags.newTagToCreate);
    if (!createdTagRes.ok) {
        return createdTagRes;
    }

    const newTargets: DAL.Tag[] = [...resolvedTags.existingTags];
    if (createdTagRes.tag && !newTargets.some((t) => t.tag_id === createdTagRes.tag!.tag_id)) {
        newTargets.push(createdTagRes.tag);
    }

    if (newTargets.length === 0) {
        return { ok: false, error: 'Retag requires at least one tag.' };
    }

    const replaceRes = DAL.replaceImageTags(
        imageId,
        newTargets.map((t) => t.tag_id)
    );
    if (replaceRes.err) {
        return { ok: false, error: 'Failed to replace tags on image.' };
    }

    const countAfter = getTagCountMap();
    const activatedTags = newTargets
        .filter((t) => (countBefore.get(t.tag_id) ?? 0) === 0 && (countAfter.get(t.tag_id) ?? 0) > 0)
        .map((t) => t.name);

    const deactivatedTags = oldTagsRes.tags
        .filter((t) => (countBefore.get(t.tag_id) ?? 0) > 0 && (countAfter.get(t.tag_id) ?? 0) === 0)
        .map((t) => t.name);

    return {
        ok: true,
        appliedTagNames: newTargets.map((t) => t.name),
        createdTagName: createdTagRes.created ? createdTagRes.tag?.name ?? null : null,
        activatedTags,
        deactivatedTags,
        needsCommandSync: activatedTags.length > 0 || deactivatedTags.length > 0,
    };
}

export interface UntagResult {
    ok: true;
    removedTagNames: string[];
    deletedImage: boolean;
    deactivatedTags: string[];
    needsCommandSync: boolean;
}

export function applyUntagImage(
    image: DAL.ImageRecord,
    tagIdsToRemove: number[],
    userCanDelete: boolean
): UntagResult | { ok: false; error: string } {
    const currentTagsRes = DAL.getTagsForImage(image.image_id);
    if (currentTagsRes.err || !currentTagsRes.tags) {
        return { ok: false, error: 'Failed to load current tags for this image.' };
    }

    const removeSet = new Set(tagIdsToRemove);
    const toRemove = currentTagsRes.tags.filter((t) => removeSet.has(t.tag_id));
    if (toRemove.length === 0) {
        return { ok: false, error: 'None of the selected tags are currently on this image.' };
    }

    const remaining = currentTagsRes.tags.filter((t) => !removeSet.has(t.tag_id));
    if (remaining.length === 0 && !userCanDelete) {
        return {
            ok: false,
            error: 'Removing the last tag would delete this image, and only admins or the uploader can delete it. Use **Retag** to swap tags instead.',
        };
    }

    const countBefore = getTagCountMap();

    for (const tag of toRemove) {
        const delRes = DAL.deleteFromImageTag(image.image_id, tag.tag_id);
        if (delRes.err) {
            return { ok: false, error: `Failed to remove tag \`${tag.name}\`.` };
        }
    }

    let deletedImage = false;
    if (remaining.length === 0) {
        const delImg = UTIL.deleteImageByHash(image.hash_id);
        if (delImg.err) {
            return { ok: false, error: 'Removed tags, but failed to delete the orphaned image.' };
        }
        deletedImage = Boolean(delImg.image);
    }

    const countAfter = getTagCountMap();
    const deactivatedTags = toRemove
        .filter((t) => (countBefore.get(t.tag_id) ?? 0) > 0 && (countAfter.get(t.tag_id) ?? 0) === 0)
        .map((t) => t.name);

    return {
        ok: true,
        removedTagNames: toRemove.map((t) => t.name),
        deletedImage,
        deactivatedTags,
        needsCommandSync: deactivatedTags.length > 0,
    };
}

export function deleteImageWithSyncCheck(
    image: DAL.ImageRecord
): {
    ok: true;
    deactivatedTags: string[];
    needsCommandSync: boolean;
} | { ok: false; error: string } {
    const tagsRes = DAL.getTagsForImage(image.image_id);
    const oldTags = !tagsRes.err && tagsRes.tags ? tagsRes.tags : [];
    const countBefore = getTagCountMap();

    const delRes = UTIL.deleteImageByHash(image.hash_id);
    if (delRes.err) {
        return { ok: false, error: delRes.err.message };
    }
    if (!delRes.image) {
        return { ok: false, error: 'That image no longer exists in the database.' };
    }

    const countAfter = getTagCountMap();
    const deactivatedTags = oldTags
        .filter((t) => (countBefore.get(t.tag_id) ?? 0) > 0 && (countAfter.get(t.tag_id) ?? 0) === 0)
        .map((t) => t.name);

    return {
        ok: true,
        deactivatedTags,
        needsCommandSync: deactivatedTags.length > 0,
    };
}

export function getTagsDeactivatedByDeletingImage(imageId: number): string[] {
    const tagsRes = DAL.getTagsForImage(imageId);
    if (tagsRes.err || !tagsRes.tags) return [];
    const counts = getTagCountMap();
    return tagsRes.tags.filter((t) => (counts.get(t.tag_id) ?? 0) === 1).map((t) => t.name);
}

export async function lookupImage(
    rawQuery: string,
    channel?: TextBasedChannel | null
): Promise<DAL.ImageRecord | null> {
    const query = rawQuery.trim();
    if (!query) return null;

    // 1. Check Discord message snowflake ID via channel fetch
    if (/^\d{17,20}$/.test(query) && channel && 'messages' in channel) {
        try {
            const msg = await channel.messages.fetch(query);
            for (const att of msg.attachments.values()) {
                const stem = att.name.replace(/\.[^/.]+$/, '');
                const res = DAL.findImageByHashId(stem);
                if (!res.err && res.image) {
                    return res.image;
                }
            }
            const candidates = extractMessageMediaCandidates(msg);
            for (const candidate of candidates) {
                const inspected = await fetchAndInspectMediaUrl(candidate.url, candidate.filename);
                if (inspected.ok && inspected.existingImage) {
                    return inspected.existingImage;
                }
            }
        } catch {
            // Fall through to DB lookup
        }
    }

    // 2. Check numeric image_id
    if (DAL.isInt(query)) {
        const res = DAL.findImageById(query);
        if (!res.err && res.image) {
            return res.image;
        }
    }

    // 3. Check full or prefix MD5 hash (stripping extension if included)
    const hashRes = DAL.findImageByHashPrefix(query);
    if (!hashRes.err && hashRes.image) {
        return hashRes.image;
    }

    return null;
}

export function isImageAttachment(attachment: {
    name?: string | null;
    contentType?: string | null;
}): boolean {
    const contentType = attachment.contentType?.toLowerCase();
    if (contentType) {
        if (
            contentType === 'image/gif' ||
            contentType === 'image/webp' ||
            contentType === 'image/png' ||
            contentType === 'image/apng' ||
            VIDEO_MIME_ALLOWLIST.has(contentType)
        ) {
            return true;
        }
        return false;
    }
    const name = (attachment.name ?? '').toLowerCase();
    return /\.(gif|webp|png|apng|mp4|webm|mov|mkv|m4v|avi|ogv)$/i.test(name);
}
