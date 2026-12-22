import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    escapeMarkdown,
    MessageFlags,
    SeparatorBuilder,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from 'discord.js';
import { truncateText } from '../../../table_ui';
import type { CustomNodeJsGlobal } from '../../../types/CustomNodeJsGlobal';
import { formatCs, formatDurationSecondsCs, type ClipLoadProgress } from './service';
import { CLIP_IDS, MIN_CLIP_DURATION_CS, type ClipState } from './types';

declare const global: CustomNodeJsGlobal;

export interface ClipMessagePayload {
    components: [ContainerBuilder];
    flags: MessageFlags.IsComponentsV2;
}

const ACCENT_LOADING = 0x3498db;
const ACCENT_ERROR = 0xe74c3c;
const ACCENT_EDITOR = 0x9b59b6;
const ACCENT_SAVED = 0x2ecc71;

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1_000_000) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1_000_000).toFixed(2)} MB`;
}

export function buildProgressBar(
    percent: number | null | undefined,
    width = 20,
    tick = 0
): string {
    if (typeof percent === 'number' && Number.isFinite(percent)) {
        const clamped = Math.min(100, Math.max(0, percent));
        const filled = Math.round((clamped / 100) * width);
        return `[${'█'.repeat(filled)}${'░'.repeat(width - filled)}] ${clamped.toFixed(1)}%`;
    }

    const pulseWidth = Math.min(4, width);
    const travel = Math.max(1, width - pulseWidth);
    const pos = tick % (travel + 1);
    return `[${'░'.repeat(pos)}${'█'.repeat(pulseWidth)}${'░'.repeat(Math.max(0, width - pos - pulseWidth))}]`;
}

export function buildClipLoadingPayload(
    progress: ClipLoadProgress,
    elapsedSec: number,
    tick: number
): ClipMessagePayload {
    const stageOrder = ['fetching_info', 'downloading', 'extracting', 'probing'] as const;
    const currentIdx = stageOrder.indexOf(progress.stage);

    const stepIcon = (stepIdx: number): string => {
        if (currentIdx > stepIdx) return '✅';
        if (currentIdx === stepIdx) return '⏳';
        return '⬜';
    };

    const step3Icon =
        progress.stage === 'extracting' || progress.stage === 'probing' ? '⏳' : '⬜';

    const lines: string[] = ['## ✂️ Preparing Audio Clip'];
    if (progress.title) {
        lines.push(`**Source:** ${escapeText(progress.title, 70)}`);
    }

    lines.push(
        '',
        `${stepIcon(0)} Fetch source info`,
        `${stepIcon(1)} Download audio`,
        `${step3Icon} Extract & analyze audio`,
        '',
        `\`${buildProgressBar(progress.percent, 20, tick)}\``
    );

    const telemetry: string[] = [];
    if (
        typeof progress.transferredBytes === 'number' &&
        progress.transferredBytes > 0
    ) {
        telemetry.push(
            typeof progress.totalBytes === 'number' && progress.totalBytes > 0
                ? `${formatBytes(progress.transferredBytes)} / ${formatBytes(progress.totalBytes)}`
                : `${formatBytes(progress.transferredBytes)}`
        );
    }
    if (progress.speed) telemetry.push(progress.speed);
    if (progress.eta) telemetry.push(`ETA ${progress.eta}`);
    if (progress.detail) telemetry.push(progress.detail);
    telemetry.push(`Elapsed ${Math.max(0, Math.floor(elapsedSec))}s`);

    lines.push(`-# ${telemetry.join(' • ')}`);

    const container = new ContainerBuilder()
        .setAccentColor(ACCENT_LOADING)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));

    return {
        components: [container],
        flags: MessageFlags.IsComponentsV2,
    };
}

export function buildClipErrorPayload(message: string): ClipMessagePayload {
    const container = new ContainerBuilder()
        .setAccentColor(ACCENT_ERROR)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`## ❌ Clip Studio Error\n${message}`)
        );

    return {
        components: [container],
        flags: MessageFlags.IsComponentsV2,
    };
}

function escapeText(raw: string, maxLen = 70): string {
    const trimmed = (raw || 'Untitled').trim() || 'Untitled';
    return escapeMarkdown(truncateText(trimmed, maxLen), {
        bulletedList: true,
        heading: true,
        maskedLink: true,
        numberedList: true,
    }).replace(/^>/, '\\>');
}

function buildDivider(): SeparatorBuilder {
    return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

export function buildTimelineBar(
    startCs: number,
    endCs: number,
    totalCs: number,
    width = 24
): string {
    if (totalCs <= 0) return '█'.repeat(width);
    const startIdx = Math.min(width - 1, Math.max(0, Math.floor((startCs / totalCs) * width)));
    const endIdx = Math.min(width, Math.max(startIdx + 1, Math.ceil((endCs / totalCs) * width)));
    const chars: string[] = [];
    for (let i = 0; i < width; i++) {
        chars.push(i >= startIdx && i < endIdx ? '█' : '░');
    }
    return chars.join('');
}

function formatStatusLine(statusMessage?: string | null): string {
    if (!statusMessage || !statusMessage.trim()) return '';
    return `\n-# ${truncateText(statusMessage.trim(), 240)}`;
}

export function buildClipEditorPayload(
    state: ClipState,
    isPreviewActive = false
): ClipMessagePayload {
    const clipLenCs = Math.max(0, state.endCs - state.startCs);
    const clipThresholdSec = global.clip_length ?? 30;
    const isShortClip = Math.ceil(clipLenCs / 100) <= clipThresholdSec;
    const kindBadge = isShortClip ? 'Clip' : 'Song';
    const timeline = buildTimelineBar(state.startCs, state.endCs, state.totalDurationCs);

    const container = new ContainerBuilder().setAccentColor(ACCENT_EDITOR);

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `## ✂️ Audio Clip Studio\n` +
                `**Name:** ${escapeText(state.clipName, 60)}\n` +
                `-# Source: ${escapeText(state.sourceLabel, 65)} (${formatCs(state.totalDurationCs)})\n` +
                `\`[${timeline}]\`\n` +
                `**Start:** \`${formatCs(state.startCs)}\` • **End:** \`${formatCs(state.endCs)}\` • **Length:** \`${formatDurationSecondsCs(clipLenCs)}\` *(${kindBadge})*\n` +
                `-# Nudge Step: **±${formatDurationSecondsCs(state.stepCs)}**` +
                formatStatusLine(state.statusMessage)
        )
    );

    container.addSeparatorComponents(buildDivider());

    const canStartMinus = state.startCs > 0;
    const canStartPlus = state.startCs + MIN_CLIP_DURATION_CS < state.endCs;
    const canEndMinus = state.endCs - MIN_CLIP_DURATION_CS > state.startCs;
    const canEndPlus = state.endCs < state.totalDurationCs;

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.START_MINUS)
                .setLabel('◀ Start')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(!canStartMinus),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.START_PLUS)
                .setLabel('Start ▶')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(!canStartPlus),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.STEP_CYCLE)
                .setLabel(`±${formatDurationSecondsCs(state.stepCs)}`)
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.END_MINUS)
                .setLabel('◀ End')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(!canEndMinus),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.END_PLUS)
                .setLabel('End ▶')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(!canEndPlus)
        )
    );

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.PREVIEW_VC)
                .setLabel('🔊 Preview')
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.MARK_START)
                .setLabel('📍 Set Start')
                .setStyle(isPreviewActive ? ButtonStyle.Success : ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.MARK_END)
                .setLabel('📍 Set End')
                .setStyle(isPreviewActive ? ButtonStyle.Success : ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.SET_TIMES)
                .setLabel('⏱️ Set Times')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.RESET)
                .setLabel('🔄 Reset')
                .setStyle(ButtonStyle.Secondary)
        )
    );

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.RENAME)
                .setLabel('✏️ Rename')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.SAVE)
                .setLabel('💾 Save Clip')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(CLIP_IDS.CANCEL)
                .setLabel('✖ Cancel')
                .setStyle(ButtonStyle.Danger)
        )
    );

    return {
        components: [container],
        flags: MessageFlags.IsComponentsV2,
    };
}

export function buildClipSavedPayload(state: ClipState): ClipMessagePayload {
    const container = new ContainerBuilder()
        .setAccentColor(ACCENT_SAVED)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `## ✅ Clip Saved!\n` +
                    `**Name:** ${escapeText(state.savedSongName ?? state.clipName, 60)}\n` +
                    `**Song ID:** \`${state.savedSongId ?? '?'}\` • **Duration:** \`${formatDurationSecondsCs(Math.max(0, state.endCs - state.startCs))}\`\n` +
                    `-# Segment: \`${formatCs(state.startCs)}\` → \`${formatCs(state.endCs)}\` from ${escapeText(state.sourceLabel, 50)}` +
                    formatStatusLine(state.statusMessage)
            )
        )
        .addSeparatorComponents(buildDivider())
        .addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(CLIP_IDS.SAVED_PLAY)
                    .setLabel('▶ Play Now')
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId(CLIP_IDS.SAVED_RENAME)
                    .setLabel('✏️ Rename')
                    .setStyle(ButtonStyle.Secondary),
                new ButtonBuilder()
                    .setCustomId(CLIP_IDS.SAVED_ANOTHER)
                    .setLabel('✂️ Clip Another')
                    .setStyle(ButtonStyle.Primary),
                new ButtonBuilder()
                    .setCustomId(CLIP_IDS.SAVED_DONE)
                    .setLabel('✖ Done')
                    .setStyle(ButtonStyle.Secondary)
            )
        );

    return {
        components: [container],
        flags: MessageFlags.IsComponentsV2,
    };
}

export function buildClipPayload(
    state: ClipState,
    isPreviewActive = false
): ClipMessagePayload {
    return state.view === 'saved'
        ? buildClipSavedPayload(state)
        : buildClipEditorPayload(state, isPreviewActive);
}
