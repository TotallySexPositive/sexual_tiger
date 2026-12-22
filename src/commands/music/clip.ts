import {
    MessageFlags,
    SlashCommandBuilder,
    type ButtonInteraction,
    type ChatInputCommandInteraction,
    type GuildMember,
    type ModalSubmitInteraction,
    type VoiceBasedChannel,
} from 'discord.js';
import * as DAL from '../../dal';
import * as UTIL from '../../utils';
import { getFallbackKey } from '../../table_ui';
import type { CustomNodeJsGlobal } from '../../types/CustomNodeJsGlobal';
import {
    buildClipRenameModal,
    buildClipSetTimesModal,
    buildClipSourceModal,
} from './clip/modals';
import {
    clampBounds,
    cleanClipName,
    formatCs,
    formatDurationSecondsCs,
    parseTimeToCs,
    playClipPreviewInVc,
    prepareSourceFromAttachment,
    prepareSourceFromUrl,
    saveClipToLibrary,
    type ClipLoadProgress,
} from './clip/service';
import {
    cleanupClipSessionFiles,
    deleteClipSessionMessage,
    dismissExpiredClipSession,
    getOrCreateClipStore,
    type ActiveClipSession,
} from './clip/session';
import {
    CLIP_IDS,
    CLIP_STEP_OPTIONS_CS,
    DEFAULT_CLIP_STEP_CS,
    MIN_CLIP_DURATION_CS,
    type ClipComponentInteraction,
    type ClipState,
} from './clip/types';
import {
    buildClipErrorPayload,
    buildClipLoadingPayload,
    buildClipPayload,
} from './clip/views';

const PROGRESS_MIN_INTERVAL_MS = 1200;
const PROGRESS_HEARTBEAT_MS = 1500;

function createClipProgressTracker(
    interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
    initialStage: ClipLoadProgress['stage']
) {
    const startedAt = Date.now();
    let tick = 0;
    let lastSentAt = 0;
    let stopped = false;
    let current: ClipLoadProgress = { stage: initialStage, percent: null };
    let inFlight: Promise<void> | null = null;

    const push = (): void => {
        if (stopped || inFlight) return;
        const elapsedSec = (Date.now() - startedAt) / 1000;
        const payload = buildClipLoadingPayload(current, elapsedSec, tick);
        lastSentAt = Date.now();
        inFlight = interaction
            .editReply(payload)
            .then(() => undefined)
            .catch(() => undefined)
            .finally(() => {
                inFlight = null;
            });
    };

    const timer = setInterval(() => {
        if (stopped) return;
        tick += 1;
        if (Date.now() - lastSentAt >= PROGRESS_MIN_INTERVAL_MS) {
            push();
        }
    }, PROGRESS_HEARTBEAT_MS);
    timer.unref?.();

    // Render initial card immediately
    push();

    return {
        update(next: ClipLoadProgress): void {
            if (stopped) return;
            const stageChanged = next.stage !== current.stage;
            current = {
                ...current,
                ...next,
                title: next.title ?? current.title,
            };
            if (stageChanged || Date.now() - lastSentAt >= PROGRESS_MIN_INTERVAL_MS) {
                tick += 1;
                push();
            }
        },
        async stop(): Promise<void> {
            stopped = true;
            clearInterval(timer);
            if (inFlight) {
                await inFlight;
            }
        },
    };
}

declare const global: CustomNodeJsGlobal;

const clipStore = getOrCreateClipStore();

function getMemberVoiceChannel(
    interaction: ButtonInteraction | ModalSubmitInteraction | ChatInputCommandInteraction
): VoiceBasedChannel | null {
    return (interaction.member as GuildMember | null)?.voice?.channel ?? null;
}

function getOptionalTextValue(interaction: ModalSubmitInteraction, customId: string): string {
    try {
        return interaction.fields.getTextInputValue(customId)?.trim() ?? '';
    } catch {
        return '';
    }
}

async function renderClipUpdate(
    interaction: ClipComponentInteraction,
    session: ActiveClipSession
): Promise<void> {
    const isPreviewActive = Boolean(session.activePreview?.isActive());
    const payload = buildClipPayload(session.state, isPreviewActive);

    if (interaction.isMessageComponent() || interaction.isFromMessage()) {
        if (interaction.deferred || interaction.replied) {
            await interaction.editReply(payload);
        } else {
            await interaction.update(payload);
        }
        clipStore.touchSession(session, interaction);
        return;
    }

    await interaction.reply({
        ...payload,
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
}

async function openClipSession(
    interaction: ChatInputCommandInteraction | ModalSubmitInteraction,
    state: ClipState
): Promise<void> {
    const payload = buildClipPayload(state);
    const ownerKey = getFallbackKey(interaction as unknown as Parameters<typeof getFallbackKey>[0]);
    const oldSession = clipStore.detachForOwner(ownerKey);

    let messageId: string;
    if (interaction.deferred || interaction.replied) {
        const [msg] = await Promise.all([
            interaction.editReply({
                ...payload,
                flags: MessageFlags.IsComponentsV2,
            }),
            oldSession
                ? Promise.all([
                      deleteClipSessionMessage(oldSession),
                      cleanupClipSessionFiles(oldSession),
                  ])
                : Promise.resolve(),
        ]);
        messageId = msg.id || ownerKey;
    } else {
        const [response] = await Promise.all([
            interaction.reply({
                ...payload,
                flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
                withResponse: true,
            }),
            oldSession
                ? Promise.all([
                      deleteClipSessionMessage(oldSession),
                      cleanupClipSessionFiles(oldSession),
                  ])
                : Promise.resolve(),
        ]);
        messageId = response.resource?.message?.id || ownerKey;
    }

    clipStore.setSession(
        messageId,
        interaction.guildId!,
        interaction.user.id,
        ownerKey,
        state,
        interaction
    );
}

function createInitialClipState(options: {
    sourceFilePath: string;
    sourceLabel: string;
    clipName: string;
    totalDurationCs: number;
    startCs?: number;
    endCs?: number;
    statusMessage?: string | null;
}): ClipState {
    const bounds = clampBounds(
        options.startCs ?? 0,
        options.endCs ?? options.totalDurationCs,
        options.totalDurationCs
    );

    return {
        view: 'editor',
        sourceFilePath: options.sourceFilePath,
        sourceLabel: options.sourceLabel,
        totalDurationCs: options.totalDurationCs,
        startCs: bounds.startCs,
        endCs: bounds.endCs,
        stepCs: DEFAULT_CLIP_STEP_CS,
        clipName: options.clipName,
        savedSongId: null,
        savedSongName: null,
        savedDurationSec: null,
        statusMessage: options.statusMessage ?? null,
    };
}

export const data = new SlashCommandBuilder()
    .setName('clip')
    .setDescription('Trim a segment from an audio/video file or URL down to 0.01s with preview.')
    .addStringOption((opt) =>
        opt
            .setName('url')
            .setDescription('URL of a video or audio file (like /download)')
            .setRequired(false)
    )
    .addAttachmentOption((opt) =>
        opt
            .setName('file')
            .setDescription('Audio or video file to clip')
            .setRequired(false)
    )
    .addStringOption((opt) =>
        opt
            .setName('name')
            .setDescription('Optional initial clip name')
            .setRequired(false)
    )
    .addStringOption((opt) =>
        opt
            .setName('start')
            .setDescription('Optional start time (e.g. 4.25 or 1:05.50)')
            .setRequired(false)
    )
    .addStringOption((opt) =>
        opt
            .setName('end')
            .setDescription('Optional end time (e.g. 9.80 or end)')
            .setRequired(false)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId) {
        await interaction.reply({
            content: 'This command can only be used inside a server.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const url = interaction.options.getString('url')?.trim() ?? '';
    const file = interaction.options.getAttachment('file');

    if (!url && !file) {
        await interaction.showModal(buildClipSourceModal(CLIP_IDS.MODAL_SOURCE));
        return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const tracker = createClipProgressTracker(interaction, file ? 'downloading' : 'fetching_info');
    let prepared;
    try {
        prepared = file
            ? await prepareSourceFromAttachment(
                  { url: file.url, name: file.name },
                  (p) => tracker.update(p)
              )
            : await prepareSourceFromUrl(url, (p) => tracker.update(p));
    } finally {
        await tracker.stop();
    }

    if (!prepared.ok) {
        await interaction.editReply(buildClipErrorPayload(prepared.error));
        return;
    }

    const rawName = interaction.options.getString('name')?.trim();
    const rawStart = interaction.options.getString('start')?.trim();
    const rawEnd = interaction.options.getString('end')?.trim();

    let startCs = 0;
    let endCs = prepared.totalDurationCs;
    const notes: string[] = [];

    if (rawStart) {
        const parsed = parseTimeToCs(rawStart, prepared.totalDurationCs);
        if (parsed.ok) {
            startCs = parsed.cs;
        } else {
            notes.push(`Start ignored: ${parsed.error}`);
        }
    }

    if (rawEnd) {
        const parsed = parseTimeToCs(rawEnd, prepared.totalDurationCs);
        if (parsed.ok) {
            endCs = parsed.cs;
        } else {
            notes.push(`End ignored: ${parsed.error}`);
        }
    }

    const state = createInitialClipState({
        sourceFilePath: prepared.sourceFilePath,
        sourceLabel: prepared.sourceLabel,
        clipName: rawName ? cleanClipName(rawName, prepared.suggestedName) : prepared.suggestedName,
        totalDurationCs: prepared.totalDurationCs,
        startCs,
        endCs,
        statusMessage: notes.length > 0 ? `⚠️ ${notes.join(' ')}` : null,
    });

    await openClipSession(interaction, state);
}

export async function launchClipStudioFromSourceModal(
    interaction: ModalSubmitInteraction
): Promise<void> {
    if (!interaction.guildId) {
        await interaction.reply({
            content: 'This command can only be used inside a server.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    let uploadedFile: { url: string; name: string } | null = null;
    try {
        const files = interaction.fields.getUploadedFiles(CLIP_IDS.INPUT_SOURCE_FILE, false);
        const first = files?.first();
        if (first) {
            uploadedFile = { url: first.url, name: first.name };
        }
    } catch {
        uploadedFile = null;
    }

    const pastedUrl = getOptionalTextValue(interaction, CLIP_IDS.INPUT_SOURCE_URL);
    const initialName = getOptionalTextValue(interaction, CLIP_IDS.INPUT_SOURCE_NAME);

    if (!uploadedFile && !pastedUrl) {
        await interaction.reply({
            content: '❌ Please upload an audio/video file or paste a URL.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const tracker = createClipProgressTracker(
        interaction,
        uploadedFile ? 'downloading' : 'fetching_info'
    );
    let prepared;
    try {
        prepared = uploadedFile
            ? await prepareSourceFromAttachment(uploadedFile, (p) => tracker.update(p))
            : await prepareSourceFromUrl(pastedUrl, (p) => tracker.update(p));
    } finally {
        await tracker.stop();
    }

    if (!prepared.ok) {
        await interaction.editReply(buildClipErrorPayload(prepared.error));
        return;
    }

    const state = createInitialClipState({
        sourceFilePath: prepared.sourceFilePath,
        sourceLabel: prepared.sourceLabel,
        clipName: initialName
            ? cleanClipName(initialName, prepared.suggestedName)
            : prepared.suggestedName,
        totalDurationCs: prepared.totalDurationCs,
        statusMessage: 'Adjust Start/End down to 0.01s, hit **Preview** to listen, then **Save Clip**!',
    });

    await openClipSession(interaction, state);
}

export async function handleClipButton(interaction: ButtonInteraction): Promise<void> {
    const session = clipStore.getSession(interaction);
    if (!session) {
        await dismissExpiredClipSession(interaction);
        return;
    }

    const state = session.state;
    const customId = interaction.customId;

    // ── Modals (must respond without deferring) ──────────────────────────────
    if (customId === CLIP_IDS.SET_TIMES) {
        await interaction.showModal(buildClipSetTimesModal(state));
        return;
    }

    if (customId === CLIP_IDS.RENAME) {
        await interaction.showModal(buildClipRenameModal(state.clipName, false));
        return;
    }

    if (customId === CLIP_IDS.SAVED_RENAME) {
        await interaction.showModal(
            buildClipRenameModal(state.savedSongName ?? state.clipName, true)
        );
        return;
    }

    // ── Step Cycling ─────────────────────────────────────────────────────────
    if (customId === CLIP_IDS.STEP_CYCLE) {
        const idx = CLIP_STEP_OPTIONS_CS.indexOf(
            state.stepCs as (typeof CLIP_STEP_OPTIONS_CS)[number]
        );
        const nextStep = CLIP_STEP_OPTIONS_CS[(idx + 1) % CLIP_STEP_OPTIONS_CS.length];
        state.stepCs = nextStep;
        state.statusMessage = `Step set to ±${formatDurationSecondsCs(nextStep)}.`;
        await renderClipUpdate(interaction, session);
        return;
    }

    // ── Bound Nudges ─────────────────────────────────────────────────────────
    if (
        customId === CLIP_IDS.START_MINUS ||
        customId === CLIP_IDS.START_PLUS ||
        customId === CLIP_IDS.END_MINUS ||
        customId === CLIP_IDS.END_PLUS
    ) {
        let nextStart = state.startCs;
        let nextEnd = state.endCs;
        if (customId === CLIP_IDS.START_MINUS) nextStart -= state.stepCs;
        if (customId === CLIP_IDS.START_PLUS) nextStart += state.stepCs;
        if (customId === CLIP_IDS.END_MINUS) nextEnd -= state.stepCs;
        if (customId === CLIP_IDS.END_PLUS) nextEnd += state.stepCs;

        const clamped = clampBounds(nextStart, nextEnd, state.totalDurationCs);
        const changed = clamped.startCs !== state.startCs || clamped.endCs !== state.endCs;
        state.startCs = clamped.startCs;
        state.endCs = clamped.endCs;

        if (changed) {
            state.statusMessage = `Selection updated: ${formatCs(state.startCs)} → ${formatCs(state.endCs)}.`;
        }
        await renderClipUpdate(interaction, session);
        return;
    }

    if (customId === CLIP_IDS.RESET) {
        if (session.activePreview) {
            session.activePreview.stop();
            session.activePreview = null;
        }
        state.startCs = 0;
        state.endCs = state.totalDurationCs;
        state.statusMessage = 'Reset selection to full source duration.';
        await renderClipUpdate(interaction, session);
        return;
    }

    // ── Voice Channel Preview ────────────────────────────────────────────────
    if (customId === CLIP_IDS.PREVIEW_VC) {
        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to preview in VC.';
            await renderClipUpdate(interaction, session);
            return;
        }

        if (session.activePreview) {
            session.activePreview.stop({ keepConnection: true });
            session.activePreview = null;
        }

        await interaction.deferUpdate();
        const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
        const playRes = await playClipPreviewInVc(
            vc,
            server,
            state.sourceFilePath,
            state.startCs,
            state.endCs
        );
        if (playRes.ok) {
            session.activePreview = playRes.preview;
            state.statusMessage = `🔊 Playing in **${vc.name}** — click **📍 Set Start** / **📍 Set End** while listening!`;
        } else {
            state.statusMessage = `❌ ${playRes.error}`;
        }
        await renderClipUpdate(interaction, session);
        return;
    }

    // ── Live Rough Markers (Set Start / Set End while previewing) ────────────
    if (customId === CLIP_IDS.MARK_START) {
        const preview = session.activePreview;
        if (!preview || !preview.isActive()) {
            state.statusMessage =
                'ℹ️ Click **🔊 Preview** first, then click **📍 Set Start** while listening!';
            await renderClipUpdate(interaction, session);
            return;
        }

        const rawPosCs = preview.getPositionCs();
        const maxStart = Math.max(0, state.totalDurationCs - MIN_CLIP_DURATION_CS);
        state.startCs = Math.min(Math.max(0, rawPosCs), maxStart);
        if (state.endCs - state.startCs < MIN_CLIP_DURATION_CS) {
            state.endCs = state.totalDurationCs;
        }
        state.statusMessage = `📍 Marked Start at \`${formatCs(state.startCs)}\` — click **📍 Set End** when ready!`;
        await renderClipUpdate(interaction, session);
        return;
    }

    if (customId === CLIP_IDS.MARK_END) {
        const preview = session.activePreview;
        if (!preview || !preview.isActive()) {
            state.statusMessage =
                'ℹ️ Click **🔊 Preview** first, then click **📍 Set End** while listening!';
            await renderClipUpdate(interaction, session);
            return;
        }

        const rawPosCs = preview.getPositionCs();
        preview.stop();
        session.activePreview = null;

        if (rawPosCs < state.startCs + MIN_CLIP_DURATION_CS) {
            state.endCs = Math.min(state.totalDurationCs, state.startCs + MIN_CLIP_DURATION_CS);
            state.statusMessage = `⚠️ Marked End was too close to Start — clamped to \`${formatCs(state.endCs)}\`.`;
        } else {
            state.endCs = Math.min(state.totalDurationCs, rawPosCs);
            state.statusMessage = `📍 Marked End at \`${formatCs(state.endCs)}\` (length \`${formatDurationSecondsCs(state.endCs - state.startCs)}\`). Fine-tune or click **🔊 Preview**!`;
        }
        await renderClipUpdate(interaction, session);
        return;
    }

    // ── Save Clip ────────────────────────────────────────────────────────────
    if (customId === CLIP_IDS.SAVE) {
        if (session.activePreview) {
            session.activePreview.stop();
            session.activePreview = null;
        }
        await interaction.deferUpdate();
        const saveRes = await saveClipToLibrary({
            sourceFilePath: state.sourceFilePath,
            startCs: state.startCs,
            endCs: state.endCs,
            clipName: state.clipName,
            userId: interaction.user.id,
        });

        if (!saveRes.ok) {
            state.statusMessage = `❌ ${saveRes.error}`;
            await renderClipUpdate(interaction, session);
            return;
        }

        state.savedSongId = saveRes.songId;
        state.savedSongName = saveRes.name;
        state.savedDurationSec = saveRes.durationSec;
        state.view = 'saved';
        state.statusMessage = null;
        await renderClipUpdate(interaction, session);
        return;
    }

    // ── Cancel / Done ────────────────────────────────────────────────────────
    if (customId === CLIP_IDS.CANCEL || customId === CLIP_IDS.SAVED_DONE) {
        clipStore.detachByMessageId(session.messageId);
        await interaction.deferUpdate();
        await Promise.all([
            interaction.deleteReply().catch(() => {}),
            cleanupClipSessionFiles(session),
        ]);
        return;
    }

    // ── Saved View Actions ───────────────────────────────────────────────────
    if (customId === CLIP_IDS.SAVED_ANOTHER) {
        state.view = 'editor';
        state.savedSongId = null;
        state.savedSongName = null;
        state.savedDurationSec = null;
        state.statusMessage = 'Ready to clip another segment from the same source!';
        await renderClipUpdate(interaction, session);
        return;
    }

    if (customId === CLIP_IDS.SAVED_PLAY) {
        const vc = getMemberVoiceChannel(interaction);
        if (!vc) {
            state.statusMessage = '❌ Join a voice channel first to play this clip.';
            await renderClipUpdate(interaction, session);
            return;
        }
        const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;
        if (!server || state.savedSongId === null) {
            state.statusMessage = '❌ Could not find saved clip to play.';
            await renderClipUpdate(interaction, session);
            return;
        }
        const sRes = DAL.findSongById(state.savedSongId);
        if (sRes.err || !sRes.song) {
            state.statusMessage = '❌ Saved clip no longer exists in the database.';
            await renderClipUpdate(interaction, session);
            return;
        }

        if (session.activePreview) {
            session.activePreview.stop();
            session.activePreview = null;
        }
        server.song_queue = [sRes.song];
        await interaction.deferUpdate();
        await UTIL.playAudio(interaction, vc, server);
        state.statusMessage = `▶ Playing **${sRes.song.name}**!`;
        await renderClipUpdate(interaction, session);
    }
}

export async function handleClipModal(interaction: ModalSubmitInteraction): Promise<void> {
    const customId = interaction.customId;

    if (customId === CLIP_IDS.MODAL_SOURCE) {
        await launchClipStudioFromSourceModal(interaction);
        return;
    }

    const session = clipStore.getSession(interaction);
    if (!session) {
        await dismissExpiredClipSession(interaction);
        return;
    }

    const state = session.state;

    if (customId === CLIP_IDS.MODAL_SET_TIMES) {
        const rawStart = getOptionalTextValue(interaction, CLIP_IDS.INPUT_START);
        const rawEnd = getOptionalTextValue(interaction, CLIP_IDS.INPUT_END);
        const rawName = getOptionalTextValue(interaction, CLIP_IDS.INPUT_TIMES_NAME);

        const parsedStart = parseTimeToCs(rawStart, state.totalDurationCs);
        if (!parsedStart.ok) {
            state.statusMessage = `❌ Start time: ${parsedStart.error}`;
            await renderClipUpdate(interaction, session);
            return;
        }

        const parsedEnd = parseTimeToCs(rawEnd, state.totalDurationCs);
        if (!parsedEnd.ok) {
            state.statusMessage = `❌ End time: ${parsedEnd.error}`;
            await renderClipUpdate(interaction, session);
            return;
        }

        if (parsedEnd.cs <= parsedStart.cs) {
            state.statusMessage = '❌ End time must be greater than Start time.';
            await renderClipUpdate(interaction, session);
            return;
        }

        const clamped = clampBounds(parsedStart.cs, parsedEnd.cs, state.totalDurationCs);
        state.startCs = clamped.startCs;
        state.endCs = clamped.endCs;

        if (rawName) {
            if (UTIL.isInt(rawName)) {
                state.statusMessage = '❌ Clip name cannot be an integer.';
                await renderClipUpdate(interaction, session);
                return;
            }
            state.clipName = rawName.slice(0, 100);
        }

        state.statusMessage = `⏱️ Set segment to ${formatCs(state.startCs)} → ${formatCs(state.endCs)}.`;
        await renderClipUpdate(interaction, session);
        return;
    }

    if (customId === CLIP_IDS.MODAL_RENAME) {
        const newName = getOptionalTextValue(interaction, CLIP_IDS.INPUT_RENAME);
        if (!newName) {
            state.statusMessage = '❌ Clip name cannot be blank.';
            await renderClipUpdate(interaction, session);
            return;
        }
        if (UTIL.isInt(newName)) {
            state.statusMessage = '❌ Clip name cannot be an integer.';
            await renderClipUpdate(interaction, session);
            return;
        }
        state.clipName = newName.slice(0, 100);
        state.statusMessage = `✏️ Renamed clip to **${state.clipName}**.`;
        await renderClipUpdate(interaction, session);
        return;
    }

    if (customId === CLIP_IDS.MODAL_SAVED_RENAME && state.savedSongId !== null) {
        const newName = getOptionalTextValue(interaction, CLIP_IDS.INPUT_SAVED_RENAME);
        if (!newName) {
            state.statusMessage = '❌ Clip name cannot be blank.';
            await renderClipUpdate(interaction, session);
            return;
        }
        if (UTIL.isInt(newName)) {
            state.statusMessage = '❌ Clip name cannot be an integer.';
            await renderClipUpdate(interaction, session);
            return;
        }

        const sRes = DAL.findSongById(state.savedSongId);
        if (sRes.err || !sRes.song) {
            state.statusMessage = '❌ Saved clip not found in database.';
            await renderClipUpdate(interaction, session);
            return;
        }

        const song = sRes.song;
        if (song.name === newName) {
            state.statusMessage = 'ℹ️ Name is unchanged.';
            await renderClipUpdate(interaction, session);
            return;
        }

        song.name = newName;
        const uRes = DAL.updateSong(song);
        if (uRes.err) {
            state.statusMessage = uRes.err.message.includes('UNIQUE')
                ? '❌ A song with that name already exists.'
                : '❌ Failed to rename clip.';
        } else {
            state.savedSongName = newName;
            state.clipName = newName;
            state.statusMessage = `✏️ Renamed saved clip to **${newName}**.`;
        }
        await renderClipUpdate(interaction, session);
    }
}
