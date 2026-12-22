import {
    ApplicationCommandType,
    ContextMenuCommandBuilder,
    MessageFlags,
    SlashCommandBuilder,
    type ButtonInteraction,
    type ChatInputCommandInteraction,
    type MessageContextMenuCommandInteraction,
    type ModalSubmitInteraction,
    type StringSelectMenuInteraction,
} from 'discord.js';
import * as DAL from '../../dal';
import * as UTIL from '../../utils';
import { getFallbackKey, type SortDirection } from '../../table_ui';
import {
    getStaticCommandNames,
    syncGuildCommands,
    type MessageContextCommandModule,
} from '../../command_registry';
import { validateTagName } from './tag_commands';
import {
    buildAddImageModal,
    buildAddTagsToImageModal,
    buildCreateTagModal,
    buildEditTagDescriptionModal,
    buildImageDashPageJumpModal,
    buildImportFromMessageModal,
    buildLookupImageModal,
    buildRetagImageModal,
    buildTagFilterModal,
    buildUntagImageModal,
} from './images/modals';
import {
    applyAddTagsToImage,
    applyRetagImage,
    applyUntagImage,
    canDeleteImage,
    deleteImageWithSyncCheck,
    downloadAndIngestImage,
    extractMessageMediaCandidates,
    fetchAndInspectMediaUrl,
    isImageAttachment,
    lookupImage,
    parseCsvTags,
    resolveTagInputs,
    type InspectMediaFailureReason,
} from './images/service';
import {
    deleteImageSessionMessage,
    dismissExpiredImageDashboard,
    getOrCreateImageDashboardStore,
    type ActiveImageDashSession,
} from './images/session';
import {
    createInitialImageDashState,
    IMG_DASH_IDS,
    IMG_DASH_PAGE_SIZE,
    type ImageDashComponentInteraction,
    type ImageDashState,
    type ImageDashView,
    type TagFilterMode,
} from './images/types';
import {
    buildImageDashboardPayload,
    escapeText,
    getFilteredTags,
} from './images/views';

const TAG_SORT_CYCLE: Array<{ field: DAL.TagSortField; dir: SortDirection }> = [
    { field: 'name', dir: 'ASC' },
    { field: 'name', dir: 'DESC' },
    { field: 'image_count', dir: 'DESC' },
    { field: 'image_count', dir: 'ASC' },
    { field: 'tag_id', dir: 'ASC' },
    { field: 'tag_id', dir: 'DESC' },
];
const TAG_FILTER_MODES: TagFilterMode[] = ['all', 'active', 'empty'];

async function postRandomTagToChannel(
    interaction: ButtonInteraction,
    tagName: string
): Promise<string> {
    const picked = UTIL.pickRandomImageFileByTag(tagName);
    if (!picked.ok) {
        return `❌ ${picked.error}`;
    }

    const payload = {
        content: `-# ${interaction.user} • \`/${picked.tag.name}\``,
        files: [picked.filePath],
    };

    try {
        if (interaction.channel && 'send' in interaction.channel) {
            await interaction.channel.send(payload);
            return `🎲 Posted a random \`/${picked.tag.name}\` image to chat!`;
        }
    } catch (err) {
        console.error('Failed to send tag image to channel:', err);
    }

    try {
        await interaction.followUp(payload);
        return `🎲 Posted a random \`/${picked.tag.name}\` image to chat!`;
    } catch (err) {
        console.error('Failed to followUp tag image:', err);
        return `❌ Could not post an image for \`/${picked.tag.name}\`.`;
    }
}

const imageDashStore = getOrCreateImageDashboardStore();

function cycleArray<T>(items: readonly T[], current: T): T {
    const idx = items.indexOf(current);
    return items[(idx + 1) % items.length];
}

function getAllTags(): DAL.TagWithCount[] {
    const res = DAL.getAllTagsWithCounts('name', 'ASC');
    return !res.err && res.tags ? res.tags : [];
}

function getCanDeleteSelectedImage(
    interaction: {
        member: ButtonInteraction['member'] | ChatInputCommandInteraction['member'] | MessageContextMenuCommandInteraction['member'] | ModalSubmitInteraction['member'] | StringSelectMenuInteraction['member'];
        user: { id: string };
    },
    state: ImageDashState
): boolean {
    if (state.selectedImageId === null) return false;
    const res = DAL.findImageById(state.selectedImageId);
    if (res.err || !res.image) return false;
    return canDeleteImage(interaction.member, interaction.user.id, res.image);
}

function getCurrentPageForView(state: ImageDashState): number {
    switch (state.view) {
        case 'tags':
            return state.tagsPage;
        case 'tag_detail':
            return state.tagDetailPage;
        case 'recent':
            return state.recentPage;
        default:
            return 1;
    }
}

function getTotalPagesForView(state: ImageDashState): number {
    let totalItems = 0;
    switch (state.view) {
        case 'tags':
            totalItems = getFilteredTags(state).length;
            break;
        case 'tag_detail':
            if (state.selectedTagId !== null) {
                const res = DAL.getImagesByTagId(state.selectedTagId);
                totalItems = !res.err && res.images ? res.images.length : 0;
            }
            break;
        case 'recent': {
            const res = DAL.getRecentImages(50);
            totalItems = !res.err && res.images ? res.images.length : 0;
            break;
        }
        default:
            totalItems = 0;
    }
    return Math.max(1, Math.ceil(totalItems / IMG_DASH_PAGE_SIZE));
}

function setPageForView(state: ImageDashState, page: number): void {
    const target = Math.max(1, page);
    switch (state.view) {
        case 'tags':
            state.tagsPage = target;
            break;
        case 'tag_detail':
            state.tagDetailPage = target;
            break;
        case 'recent':
            state.recentPage = target;
            break;
    }
}

function openImageDetail(state: ImageDashState, imageId: number, fromView: ImageDashView): void {
    state.previousView = fromView;
    state.selectedImageId = imageId;
    state.view = 'image_detail';
}

function formatSyncSuffix(sync: { added: string[]; removed: string[]; error?: Error }): string {
    const parts: string[] = [];
    if (sync.added.length > 0) {
        parts.push(`✨ Activated ${sync.added.map((t) => `\`/${t}\``).join(', ')}!`);
    }
    if (sync.removed.length > 0) {
        parts.push(`💤 Deactivated ${sync.removed.map((t) => `\`/${t}\``).join(', ')}.`);
    }
    if (sync.error) {
        parts.push('⚠️ Command sync had an error; try `/reload`.');
    }
    return parts.length > 0 ? ` ${parts.join(' ')}` : '';
}

async function renderImageDashUpdate(
    interaction: ImageDashComponentInteraction,
    session: ActiveImageDashSession
): Promise<void> {
    const payload = buildImageDashboardPayload(session.state, {
        isAdmin: UTIL.isAdmin(interaction.member),
        canDeleteSelectedImage: getCanDeleteSelectedImage(interaction, session.state),
    });

    if (interaction.isMessageComponent() || interaction.isFromMessage()) {
        if (interaction.deferred || interaction.replied) {
            await interaction.editReply(payload);
        } else {
            await interaction.update(payload);
        }
        imageDashStore.touchSession(session, interaction);
        return;
    }

    await interaction.reply({
        ...payload,
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    });
}

function getOptionalSelectValues(
    interaction: ModalSubmitInteraction,
    customId: string
): string[] {
    try {
        return [...(interaction.fields.getStringSelectValues(customId) ?? [])];
    } catch {
        return [];
    }
}

function getOptionalTextValue(
    interaction: ModalSubmitInteraction,
    customId: string
): string {
    try {
        return interaction.fields.getTextInputValue(customId)?.trim() ?? '';
    } catch {
        return '';
    }
}

async function openNewSession(
    interaction: ChatInputCommandInteraction | MessageContextMenuCommandInteraction,
    state: ImageDashState
): Promise<void> {
    const payload = buildImageDashboardPayload(state, {
        isAdmin: UTIL.isAdmin(interaction.member),
        canDeleteSelectedImage: getCanDeleteSelectedImage(interaction, state),
    });

    const ownerKey = getFallbackKey(interaction as unknown as Parameters<typeof getFallbackKey>[0]);
    const oldSession = imageDashStore.detachForOwner(ownerKey);

    let messageId: string;
    if (interaction.deferred || interaction.replied) {
        const [msg] = await Promise.all([
            interaction.editReply({
                ...payload,
                flags: MessageFlags.IsComponentsV2,
            }),
            oldSession ? deleteImageSessionMessage(oldSession) : Promise.resolve(),
        ]);
        messageId = msg.id || ownerKey;
    } else {
        const [response] = await Promise.all([
            interaction.reply({
                ...payload,
                flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
                withResponse: true,
            }),
            oldSession ? deleteImageSessionMessage(oldSession) : Promise.resolve(),
        ]);
        messageId = response.resource?.message?.id || ownerKey;
    }

    imageDashStore.setSession(
        messageId,
        interaction.guildId!,
        interaction.user.id,
        ownerKey,
        state,
        interaction
    );
}

export const data = new SlashCommandBuilder()
    .setName('images')
    .setDescription('Open the image & tag management dashboard.')
    .addStringOption((opt) =>
        opt
            .setName('lookup')
            .setDescription('Optional image ID, hash, message ID, or tag name to jump to')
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

    const state = createInitialImageDashState();
    const lookupQuery = interaction.options.getString('lookup')?.trim();

    if (lookupQuery) {
        const img = await lookupImage(lookupQuery, interaction.channel);
        if (img) {
            openImageDetail(state, img.image_id, 'home');
        } else {
            const tagRes = DAL.findTagByName(lookupQuery);
            if (!tagRes.err && tagRes.tag) {
                state.selectedTagId = tagRes.tag.tag_id;
                state.tagDetailPage = 1;
                state.view = 'tag_detail';
            } else {
                state.statusMessage = `ℹ️ No image or tag matched \`${escapeText(lookupQuery, 30)}\`.`;
            }
        }
    }

    await openNewSession(interaction, state);
}

const MEDIA_ERROR_PRIORITY: Record<InspectMediaFailureReason, number> = {
    too_large: 4,
    too_long: 4,
    not_animated: 3,
    fetch_error: 2,
    db_error: 2,
    not_image: 1,
    invalid_url: 0,
};

async function executeManageImageContext(
    interaction: MessageContextMenuCommandInteraction
): Promise<void> {
    if (!interaction.guildId) {
        await interaction.reply({
            content: 'This command can only be used inside a server.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    // 1. Fast path (no network): check if any attachment filename stem matches a DB hash.
    for (const att of interaction.targetMessage.attachments.values()) {
        const stem = att.name.replace(/\.[^/.]+$/, '');
        const res = DAL.findImageByHashId(stem);
        if (!res.err && res.image) {
            const state = createInitialImageDashState();
            openImageDetail(state, res.image.image_id, 'home');
            await openNewSession(interaction, state);
            return;
        }
    }

    // 2. Collect candidates from attachments, Discord-rendered embeds (including gifv), and content URLs.
    const candidates = extractMessageMediaCandidates(interaction.targetMessage);
    if (candidates.length === 0) {
        await interaction.reply({
            content: 'That message does not contain any attached or linked images.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    let bestFailure: { reason: InspectMediaFailureReason; error: string } | null = null;

    for (const candidate of candidates) {
        const inspected = await fetchAndInspectMediaUrl(candidate.url, candidate.filename);
        if (inspected.ok && inspected.existingImage) {
            const state = createInitialImageDashState();
            openImageDetail(state, inspected.existingImage.image_id, 'home');
            await openNewSession(interaction, state);
            return;
        }
        if (inspected.ok && !inspected.existingImage) {
            const state = createInitialImageDashState();
            state.view = 'import_from_message';
            state.pendingImportUrl = inspected.resolvedUrl;
            state.pendingImportFilename = inspected.filename;
            state.pendingImportIsVideo = inspected.mediaKind === 'video';
            state.pendingImportDurationSec =
                inspected.mediaKind === 'video' ? inspected.durationSec : null;
            await openNewSession(interaction, state);
            return;
        }
        if (
            !bestFailure ||
            MEDIA_ERROR_PRIORITY[inspected.reason] > MEDIA_ERROR_PRIORITY[bestFailure.reason]
        ) {
            bestFailure = { reason: inspected.reason, error: inspected.error };
        }
    }

    await interaction.editReply({
        content:
            bestFailure?.error ??
            'That message does not contain a tracked image or an animated image (GIF, WebP, or APNG) to import.',
    });
}

export const contextCommands: MessageContextCommandModule[] = [
    {
        data: new ContextMenuCommandBuilder()
            .setName('Manage Image')
            .setType(ApplicationCommandType.Message),
        execute: executeManageImageContext,
    },
];

export async function handleImageDashboardButton(interaction: ButtonInteraction): Promise<void> {
    const session = imageDashStore.getSession(interaction);
    if (!session) {
        await dismissExpiredImageDashboard(interaction);
        return;
    }

    const state = session.state;
    const customId = interaction.customId;

    // ── Modals (must respond immediately without deferring) ──────────────────
    switch (customId) {
        case IMG_DASH_IDS.HOME_ADD_IMAGE:
        case IMG_DASH_IDS.R_ADD_IMAGE:
            await interaction.showModal(buildAddImageModal(getAllTags()));
            return;
        case IMG_DASH_IDS.TD_ADD_IMAGE: {
            const tag =
                state.selectedTagId !== null ? DAL.findTagById(state.selectedTagId).tag : null;
            await interaction.showModal(buildAddImageModal(getAllTags(), tag ?? null));
            return;
        }
        case IMG_DASH_IDS.IMPORT_OPEN_MODAL:
            await interaction.showModal(
                buildImportFromMessageModal(getAllTags(), state.pendingImportFilename)
            );
            return;
        case IMG_DASH_IDS.HOME_NEW_TAG:
        case IMG_DASH_IDS.T_NEW_TAG:
            await interaction.showModal(buildCreateTagModal());
            return;
        case IMG_DASH_IDS.TD_EDIT_DESC: {
            const tag =
                state.selectedTagId !== null ? DAL.findTagById(state.selectedTagId).tag : null;
            if (!tag) {
                state.statusMessage = '⚠️ That tag no longer exists.';
                state.view = 'tags';
                await renderImageDashUpdate(interaction, session);
                return;
            }
            await interaction.showModal(buildEditTagDescriptionModal(tag));
            return;
        }
        case IMG_DASH_IDS.ID_ADD_TAGS: {
            if (state.selectedImageId === null) return;
            const currentTags = DAL.getTagsForImage(state.selectedImageId).tags ?? [];
            const currentIds = new Set(currentTags.map((t) => t.tag_id));
            await interaction.showModal(buildAddTagsToImageModal(getAllTags(), currentIds));
            return;
        }
        case IMG_DASH_IDS.ID_RETAG: {
            if (state.selectedImageId === null) return;
            const currentTags = DAL.getTagsForImage(state.selectedImageId).tags ?? [];
            await interaction.showModal(buildRetagImageModal(getAllTags(), currentTags));
            return;
        }
        case IMG_DASH_IDS.ID_UNTAG: {
            if (state.selectedImageId === null) return;
            const currentTags = DAL.getTagsForImage(state.selectedImageId).tags ?? [];
            if (currentTags.length === 0) {
                state.statusMessage = 'ℹ️ This image has no tags to remove.';
                await renderImageDashUpdate(interaction, session);
                return;
            }
            await interaction.showModal(buildUntagImageModal(currentTags));
            return;
        }
        case IMG_DASH_IDS.HOME_LOOKUP:
        case IMG_DASH_IDS.R_LOOKUP:
        case IMG_DASH_IDS.NAV_LOOKUP:
            await interaction.showModal(buildLookupImageModal());
            return;
        case IMG_DASH_IDS.T_FILTER_MODAL:
            await interaction.showModal(buildTagFilterModal(state.tagsSearchTerm));
            return;
        case IMG_DASH_IDS.PG_INFO: {
            const totalPages = getTotalPagesForView(state);
            const currentPage = Math.min(getCurrentPageForView(state), totalPages);
            await interaction.showModal(buildImageDashPageJumpModal(currentPage, totalPages));
            return;
        }
    }

    // ── Navigation ───────────────────────────────────────────────────────────
    switch (customId) {
        case IMG_DASH_IDS.NAV_HOME:
        case IMG_DASH_IDS.IMPORT_OPEN_HOME:
            state.view = 'home';
            state.statusMessage = null;
            await renderImageDashUpdate(interaction, session);
            return;
        case IMG_DASH_IDS.HOME_REFRESH:
            state.statusMessage = null;
            await renderImageDashUpdate(interaction, session);
            return;
        case IMG_DASH_IDS.NAV_TAGS:
        case IMG_DASH_IDS.TD_BACK:
            state.view = 'tags';
            state.statusMessage = null;
            await renderImageDashUpdate(interaction, session);
            return;
        case IMG_DASH_IDS.NAV_RECENT:
            state.view = 'recent';
            state.statusMessage = null;
            await renderImageDashUpdate(interaction, session);
            return;
        case IMG_DASH_IDS.ID_BACK:
            state.view =
                state.previousView &&
                state.previousView !== 'image_detail' &&
                state.previousView !== 'confirm_delete_image'
                    ? state.previousView
                    : 'recent';
            state.statusMessage = null;
            await renderImageDashUpdate(interaction, session);
            return;
    }

    // ── Pagination ───────────────────────────────────────────────────────────
    if (
        customId === IMG_DASH_IDS.PG_FIRST ||
        customId === IMG_DASH_IDS.PG_PREV ||
        customId === IMG_DASH_IDS.PG_NEXT ||
        customId === IMG_DASH_IDS.PG_LAST
    ) {
        const currentPage = getCurrentPageForView(state);
        const nextPage =
            customId === IMG_DASH_IDS.PG_FIRST
                ? 1
                : customId === IMG_DASH_IDS.PG_PREV
                  ? Math.max(1, currentPage - 1)
                  : customId === IMG_DASH_IDS.PG_NEXT
                    ? currentPage + 1
                    : Number.MAX_SAFE_INTEGER;
        setPageForView(state, nextPage);
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Tags List Controls ───────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.T_SORT_FIELD) {
        const currentIdx = TAG_SORT_CYCLE.findIndex(
            (s) => s.field === state.tagsSortField && s.dir === state.tagsSortDir
        );
        const next = TAG_SORT_CYCLE[(currentIdx + 1) % TAG_SORT_CYCLE.length];
        state.tagsSortField = next.field;
        state.tagsSortDir = next.dir;
        state.tagsPage = 1;
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId === IMG_DASH_IDS.T_SORT_DIR) {
        state.tagsSortDir = state.tagsSortDir === 'ASC' ? 'DESC' : 'ASC';
        state.tagsPage = 1;
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId === IMG_DASH_IDS.T_FILTER_MODE) {
        state.tagsFilterMode = cycleArray(TAG_FILTER_MODES, state.tagsFilterMode);
        state.tagsPage = 1;
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId === IMG_DASH_IDS.T_ROW_MODE) {
        state.tagsRowMode = state.tagsRowMode === 'open' ? 'post' : 'open';
        state.statusMessage =
            state.tagsRowMode === 'post'
                ? '🎲 Row buttons set to **Post** — click any tag to send a random image to chat.'
                : '📂 Row buttons set to **Open** — click any tag to view and manage its images.';
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId.startsWith(IMG_DASH_IDS.T_ROW_PREFIX)) {
        const tagId = Number.parseInt(customId.slice(IMG_DASH_IDS.T_ROW_PREFIX.length), 10);
        if (Number.isFinite(tagId)) {
            if (state.tagsRowMode === 'post') {
                const tag = DAL.findTagById(tagId).tag;
                if (!tag) {
                    state.statusMessage = '⚠️ That tag no longer exists.';
                    await renderImageDashUpdate(interaction, session);
                    return;
                }
                await interaction.deferUpdate();
                state.statusMessage = await postRandomTagToChannel(interaction, tag.name);
                await renderImageDashUpdate(interaction, session);
                return;
            }
            state.selectedTagId = tagId;
            state.tagDetailPage = 1;
            state.view = 'tag_detail';
            state.statusMessage = null;
        }
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId === IMG_DASH_IDS.TD_POST_RANDOM) {
        const tag =
            state.selectedTagId !== null ? DAL.findTagById(state.selectedTagId).tag : undefined;
        if (!tag) {
            state.view = 'tags';
            state.statusMessage = '⚠️ That tag no longer exists.';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        await interaction.deferUpdate();
        state.statusMessage = await postRandomTagToChannel(interaction, tag.name);
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Row Open Image Detail ────────────────────────────────────────────────
    if (customId.startsWith(IMG_DASH_IDS.TD_ROW_PREFIX)) {
        const imageId = Number.parseInt(customId.slice(IMG_DASH_IDS.TD_ROW_PREFIX.length), 10);
        if (Number.isFinite(imageId)) {
            openImageDetail(state, imageId, 'tag_detail');
            state.statusMessage = null;
        }
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId.startsWith(IMG_DASH_IDS.R_ROW_PREFIX)) {
        const imageId = Number.parseInt(customId.slice(IMG_DASH_IDS.R_ROW_PREFIX.length), 10);
        if (Number.isFinite(imageId)) {
            openImageDetail(state, imageId, 'recent');
            state.statusMessage = null;
        }
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Delete Image Flow ────────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.ID_DELETE_CONFIRM) {
        if (!getCanDeleteSelectedImage(interaction, state)) {
            state.statusMessage = '❌ Only admins or the uploader can delete this image.';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        state.view = 'confirm_delete_image';
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId === IMG_DASH_IDS.ID_DELETE_CANCEL) {
        state.view = 'image_detail';
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId === IMG_DASH_IDS.ID_DELETE_EXECUTE) {
        if (state.selectedImageId === null) {
            state.view = 'recent';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        const imgRes = DAL.findImageById(state.selectedImageId);
        if (imgRes.err || !imgRes.image) {
            state.view = 'recent';
            state.statusMessage = '⚠️ That image no longer exists.';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        if (!canDeleteImage(interaction.member, interaction.user.id, imgRes.image)) {
            state.view = 'image_detail';
            state.statusMessage = '❌ Only admins or the uploader can delete this image.';
            await renderImageDashUpdate(interaction, session);
            return;
        }

        await interaction.deferUpdate();
        const delRes = deleteImageWithSyncCheck(imgRes.image);
        if (!delRes.ok) {
            state.view = 'image_detail';
            state.statusMessage = `❌ ${delRes.error}`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        let msg = `🗑️ Deleted image #${imgRes.image.image_id}.`;
        if (delRes.needsCommandSync) {
            const sync = await syncGuildCommands(interaction.client, interaction.guildId ?? undefined);
            msg += formatSyncSuffix(sync);
        }

        state.selectedImageId = null;
        state.view =
            state.previousView &&
            state.previousView !== 'image_detail' &&
            state.previousView !== 'confirm_delete_image'
                ? state.previousView
                : 'recent';
        state.statusMessage = msg;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Delete Tag Flow (empty tags, admin only) ─────────────────────────────
    if (customId === IMG_DASH_IDS.TD_DELETE_CONFIRM) {
        if (!UTIL.isAdmin(interaction.member)) {
            state.statusMessage = '❌ Only server administrators can delete tags.';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        if (state.selectedTagId === null) return;
        const images = DAL.getImagesByTagId(state.selectedTagId).images ?? [];
        if (images.length > 0) {
            state.statusMessage = '❌ Only empty tags (0 images) can be deleted.';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        state.view = 'confirm_delete_tag';
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId === IMG_DASH_IDS.TD_DELETE_CANCEL) {
        state.view = 'tag_detail';
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    if (customId === IMG_DASH_IDS.TD_DELETE_EXECUTE) {
        if (!UTIL.isAdmin(interaction.member)) {
            state.view = 'tag_detail';
            state.statusMessage = '❌ Only server administrators can delete tags.';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        if (state.selectedTagId === null) {
            state.view = 'tags';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        const tag = DAL.findTagById(state.selectedTagId).tag;
        const images = DAL.getImagesByTagId(state.selectedTagId).images ?? [];
        if (!tag) {
            state.view = 'tags';
            state.statusMessage = '⚠️ Tag already deleted.';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        if (images.length > 0) {
            state.view = 'tag_detail';
            state.statusMessage = '❌ Cannot delete a tag that still has images.';
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const delRes = DAL.deleteTagById(tag.tag_id);
        if (delRes.err) {
            state.view = 'tag_detail';
            state.statusMessage = `❌ Failed to delete tag \`${tag.name}\`.`;
        } else {
            state.selectedTagId = null;
            state.view = 'tags';
            state.statusMessage = `🗑️ Deleted empty tag \`${tag.name}\`.`;
        }
        await renderImageDashUpdate(interaction, session);
    }
}

export async function handleImageDashboardSelect(
    interaction: StringSelectMenuInteraction
): Promise<void> {
    const session = imageDashStore.getSession(interaction);
    if (!session) {
        await dismissExpiredImageDashboard(interaction);
        return;
    }
    await renderImageDashUpdate(interaction, session);
}

export async function handleImageDashboardModal(
    interaction: ModalSubmitInteraction
): Promise<void> {
    const session = imageDashStore.getSession(interaction);
    if (!session) {
        await dismissExpiredImageDashboard(interaction);
        return;
    }

    const state = session.state;
    const customId = interaction.customId;
    const reservedNames = getStaticCommandNames();

    // ── Add Image / Import From Message ──────────────────────────────────────
    if (
        customId === IMG_DASH_IDS.MODAL_ADD_IMAGE ||
        customId === IMG_DASH_IDS.MODAL_ADD_IMAGE_TAG ||
        customId === IMG_DASH_IDS.MODAL_IMPORT_IMAGE
    ) {
        let imageUrl = '';
        if (customId === IMG_DASH_IDS.MODAL_IMPORT_IMAGE) {
            imageUrl = state.pendingImportUrl ?? '';
        } else {
            let uploadedUrl = '';
            try {
                const uploaded = interaction.fields.getUploadedFiles(
                    IMG_DASH_IDS.INPUT_ADD_FILE,
                    false
                );
                const first = uploaded?.first();
                if (first) {
                    if (!isImageAttachment(first)) {
                        state.statusMessage =
                            '❌ Only animated images (GIF, WebP, APNG) or short videos (MP4, WebM, MOV, ≤ 15s) can be added.';
                        await renderImageDashUpdate(interaction, session);
                        return;
                    }
                    uploadedUrl = first.url;
                }
            } catch {
                uploadedUrl = '';
            }
            const pastedUrl = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_ADD_URL);
            imageUrl = uploadedUrl || pastedUrl;
        }

        if (!imageUrl) {
            state.statusMessage = '❌ Upload an image file or paste an image URL.';
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const selectedTagNames = getOptionalSelectValues(interaction, IMG_DASH_IDS.INPUT_TAG_SELECT);
        const typedTagsCsv = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_TAG_CSV);
        const newTagName = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_NEW_TAG);

        const resolved = resolveTagInputs({
            selectedTagNames,
            typedTagsCsv,
            newTagName,
            reservedNames,
            requireAtLeastOne: true,
        });
        if (!resolved.ok) {
            state.statusMessage = `❌ ${resolved.error}`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        if (interaction.isFromMessage() && !interaction.deferred && !interaction.replied) {
            await interaction.deferUpdate();
        }

        const result = await downloadAndIngestImage({
            url: imageUrl,
            resolvedTags: resolved.value,
            userId: interaction.user.id,
        });

        if (!result.ok) {
            state.statusMessage = `❌ ${result.error}`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const tagListText = result.appliedTagNames.map((t) => `\`${t}\``).join(', ');
        let msg = result.isDuplicate
            ? `ℹ️ Image already existed as #${result.image.image_id} — attached tag(s): ${tagListText}.`
            : result.convertedFromVideo
              ? `🎞️ Converted video to GIF & added image #${result.image.image_id} with tag(s): ${tagListText}.`
              : `✅ Added image #${result.image.image_id} with tag(s): ${tagListText}.`;

        if (result.needsCommandSync) {
            const sync = await syncGuildCommands(interaction.client, interaction.guildId ?? undefined);
            msg += formatSyncSuffix(sync);
        }

        state.pendingImportUrl = null;
        state.pendingImportFilename = null;
        state.pendingImportIsVideo = false;
        state.pendingImportDurationSec = null;
        openImageDetail(state, result.image.image_id, state.view === 'import_from_message' ? 'home' : state.view);
        state.statusMessage = msg;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Create Tag ───────────────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.MODAL_CREATE_TAG) {
        const rawName = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_CREATE_TAG_NAME);
        const description = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_CREATE_TAG_DESC) || null;

        const validation = validateTagName(rawName, reservedNames);
        if (!validation.ok) {
            state.statusMessage = `❌ ${validation.error}`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const existing = DAL.findTagByName(validation.name);
        if (!existing.err && existing.tag) {
            state.selectedTagId = existing.tag.tag_id;
            state.tagDetailPage = 1;
            state.view = 'tag_detail';
            state.statusMessage = `ℹ️ Tag \`${existing.tag.name}\` already exists!`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const created = DAL.createTag(validation.name, description);
        if (created.err || !created.info) {
            state.statusMessage = created.err?.message.includes('UNIQUE')
                ? `ℹ️ Tag \`${validation.name}\` already exists.`
                : '❌ Failed to create tag.';
            await renderImageDashUpdate(interaction, session);
            return;
        }

        state.selectedTagId = Number(created.info.lastInsertRowid);
        state.tagDetailPage = 1;
        state.view = 'tag_detail';
        state.statusMessage = `✅ Created \`${validation.name}\`! Add at least **1 image** to activate \`/${validation.name}\`.`;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Edit Tag Description ─────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.MODAL_EDIT_TAG_DESC && state.selectedTagId !== null) {
        const tag = DAL.findTagById(state.selectedTagId).tag;
        if (!tag) {
            state.view = 'tags';
            state.statusMessage = '⚠️ That tag no longer exists.';
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const rawDesc = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_EDIT_TAG_DESC);
        const newDesc = rawDesc ? rawDesc.slice(0, 100) : null;

        const updateRes = DAL.updateTagDescription(tag.tag_id, newDesc);
        if (updateRes.err) {
            state.statusMessage = '❌ Failed to update tag description.';
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const imagesCount = (DAL.getImagesByTagId(tag.tag_id).images ?? []).length;
        let msg = newDesc
            ? `✏️ Updated description for \`${tag.name}\`.`
            : `✏️ Reset description for \`${tag.name}\` to default.`;

        if (imagesCount > 0) {
            if (interaction.isFromMessage() && !interaction.deferred && !interaction.replied) {
                await interaction.deferUpdate();
            }
            const sync = await syncGuildCommands(interaction.client, interaction.guildId ?? undefined);
            if (sync.error) {
                msg += ' ⚠️ Failed to refresh Discord command description.';
            } else {
                msg += ' Synced with Discord!';
            }
        }

        state.statusMessage = msg;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Add Tags to Image ────────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.MODAL_IMAGE_ADD_TAGS && state.selectedImageId !== null) {
        const selectedTagNames = getOptionalSelectValues(interaction, IMG_DASH_IDS.INPUT_TAG_SELECT);
        const typedTagsCsv = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_TAG_CSV);
        const newTagName = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_NEW_TAG);

        const resolved = resolveTagInputs({
            selectedTagNames,
            typedTagsCsv,
            newTagName,
            reservedNames,
            requireAtLeastOne: true,
        });
        if (!resolved.ok) {
            state.statusMessage = `❌ ${resolved.error}`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const res = applyAddTagsToImage(state.selectedImageId, resolved.value);
        if (!res.ok) {
            state.statusMessage = `❌ ${res.error}`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        let msg = `✅ Added tag(s): ${res.appliedTagNames.map((t) => `\`${t}\``).join(', ')}.`;
        if (res.needsCommandSync) {
            if (interaction.isFromMessage() && !interaction.deferred && !interaction.replied) {
                await interaction.deferUpdate();
            }
            const sync = await syncGuildCommands(interaction.client, interaction.guildId ?? undefined);
            msg += formatSyncSuffix(sync);
        }

        state.statusMessage = msg;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Retag Image ──────────────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.MODAL_IMAGE_RETAG && state.selectedImageId !== null) {
        const selectedTagNames = getOptionalSelectValues(interaction, IMG_DASH_IDS.INPUT_TAG_SELECT);
        const typedTagsCsv = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_TAG_CSV);
        const newTagName = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_NEW_TAG);

        const resolved = resolveTagInputs({
            selectedTagNames,
            typedTagsCsv,
            newTagName,
            reservedNames,
            requireAtLeastOne: true,
        });
        if (!resolved.ok) {
            state.statusMessage = `❌ ${resolved.error}`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const res = applyRetagImage(state.selectedImageId, resolved.value);
        if (!res.ok) {
            state.statusMessage = `❌ ${res.error}`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        let msg = `🔄 Replaced tags with: ${res.appliedTagNames.map((t) => `\`${t}\``).join(', ')}.`;
        if (res.needsCommandSync) {
            if (interaction.isFromMessage() && !interaction.deferred && !interaction.replied) {
                await interaction.deferUpdate();
            }
            const sync = await syncGuildCommands(interaction.client, interaction.guildId ?? undefined);
            msg += formatSyncSuffix(sync);
        }

        state.statusMessage = msg;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Untag Image ──────────────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.MODAL_IMAGE_UNTAG && state.selectedImageId !== null) {
        const imgRes = DAL.findImageById(state.selectedImageId);
        if (imgRes.err || !imgRes.image) {
            state.view = 'recent';
            state.statusMessage = '⚠️ That image no longer exists.';
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const selectedIds = getOptionalSelectValues(interaction, IMG_DASH_IDS.INPUT_UNTAG_SELECT)
            .map((v) => Number.parseInt(v, 10))
            .filter((n) => Number.isFinite(n));

        const csvNames = parseCsvTags(getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_UNTAG_CSV));
        if (csvNames.length > 0) {
            const found = DAL.findTagsByNames(csvNames);
            if (!found.err && found.tags) {
                for (const t of found.tags) {
                    if (!selectedIds.includes(t.tag_id)) selectedIds.push(t.tag_id);
                }
            }
        }

        if (selectedIds.length === 0) {
            state.statusMessage = '❌ Select at least one tag to remove.';
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const userCanDel = canDeleteImage(interaction.member, interaction.user.id, imgRes.image);
        const res = applyUntagImage(imgRes.image, selectedIds, userCanDel);
        if (!res.ok) {
            state.statusMessage = `❌ ${res.error}`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        let msg = res.deletedImage
            ? `🗑️ Removed last tag(s) (${res.removedTagNames.map((t) => `\`${t}\``).join(', ')}) and deleted orphaned image #${imgRes.image.image_id}.`
            : `➖ Removed tag(s): ${res.removedTagNames.map((t) => `\`${t}\``).join(', ')}.`;

        if (res.needsCommandSync) {
            if (interaction.isFromMessage() && !interaction.deferred && !interaction.replied) {
                await interaction.deferUpdate();
            }
            const sync = await syncGuildCommands(interaction.client, interaction.guildId ?? undefined);
            msg += formatSyncSuffix(sync);
        }

        if (res.deletedImage) {
            state.selectedImageId = null;
            state.view =
                state.previousView &&
                state.previousView !== 'image_detail' &&
                state.previousView !== 'confirm_delete_image'
                    ? state.previousView
                    : 'recent';
        }

        state.statusMessage = msg;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Lookup Image ─────────────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.MODAL_LOOKUP) {
        const query = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_LOOKUP);
        if (!query) {
            state.statusMessage = '❌ Enter an image ID, hash (or prefix), or message ID.';
            await renderImageDashUpdate(interaction, session);
            return;
        }

        const img = await lookupImage(query, interaction.channel);
        if (!img) {
            state.statusMessage = `ℹ️ No image found matching \`${escapeText(query, 32)}\`.`;
            await renderImageDashUpdate(interaction, session);
            return;
        }

        openImageDetail(state, img.image_id, state.view === 'image_detail' ? (state.previousView ?? 'home') : state.view);
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Tag Filter ───────────────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.MODAL_TAG_FILTER) {
        const term = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_TAG_FILTER);
        state.tagsSearchTerm = term || null;
        state.tagsPage = 1;
        state.view = 'tags';
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
        return;
    }

    // ── Page Jump ────────────────────────────────────────────────────────────
    if (customId === IMG_DASH_IDS.MODAL_PAGE_JUMP) {
        const raw = getOptionalTextValue(interaction, IMG_DASH_IDS.INPUT_PAGE_JUMP);
        if (!/^\d+$/.test(raw) || Number.parseInt(raw, 10) < 1) {
            state.statusMessage = '❌ Please enter a valid positive page number.';
            await renderImageDashUpdate(interaction, session);
            return;
        }
        setPageForView(state, Number.parseInt(raw, 10));
        state.statusMessage = null;
        await renderImageDashUpdate(interaction, session);
    }
}
