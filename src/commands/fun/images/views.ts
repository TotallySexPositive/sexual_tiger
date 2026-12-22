import fs from 'node:fs';
import path from 'node:path';
import {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    escapeMarkdown,
    MessageFlags,
    SectionBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
    TextDisplayBuilder,
    ThumbnailBuilder,
} from 'discord.js';
import * as DAL from '../../../dal';
import { truncateText } from '../../../table_ui';
import { getCommandSlotSummary } from '../../../command_registry';
import type { CustomNodeJsGlobal } from '../../../types/CustomNodeJsGlobal';
import { formatTagDescription } from '../tag_commands';
import { getTagsDeactivatedByDeletingImage } from './service';
import {
    IMG_DASH_IDS,
    IMG_DASH_PAGE_SIZE,
    type ImageDashNavTab,
    type ImageDashState,
    type ImageDashView,
    type TagFilterMode,
} from './types';

declare const global: CustomNodeJsGlobal;

export interface ImageDashboardPayload {
    components: [ContainerBuilder];
    files: AttachmentBuilder[];
    flags: MessageFlags.IsComponentsV2;
}

const ACCENT_HOME = 0x9b59b6;
const ACCENT_TAGS = 0x3498db;
const ACCENT_IMAGE = 0x2ecc71;
const ACCENT_DANGER = 0xe74c3c;

const TAG_SORT_LABELS: Record<DAL.TagSortField, string> = {
    name: 'Name',
    image_count: 'Images',
    tag_id: 'ID',
};

const TAG_FILTER_LABELS: Record<TagFilterMode, string> = {
    all: 'All',
    active: 'Active',
    empty: 'Empty',
};

export function escapeText(raw?: string | null, maxLen = 65): string {
    const trimmed = (raw || 'Unknown').trim() || 'Unknown';
    const truncated = truncateText(trimmed, maxLen);
    return escapeMarkdown(truncated, {
        bulletedList: true,
        heading: true,
        maskedLink: true,
        numberedList: true,
    }).replace(/^>/, '\\>');
}

function buildDivider(): SeparatorBuilder {
    return new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
}

function formatStatusLine(statusMessage?: string | null): string {
    if (!statusMessage || !statusMessage.trim()) return '';
    return `\n-# ${truncateText(statusMessage.trim(), 240)}`;
}

function formatUploader(addedBy: string, username: string | null): string {
    if (username && username.trim()) {
        return escapeText(username, 32);
    }
    return `<@${addedBy}>`;
}

function paginateItems<T>(
    items: T[],
    requestedPage: number,
    pageSize = IMG_DASH_PAGE_SIZE
): {
    displayed: T[];
    page: number;
    totalPages: number;
} {
    const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
    const page = Math.min(Math.max(1, requestedPage), totalPages);
    const startIdx = (page - 1) * pageSize;
    return {
        displayed: items.slice(startIdx, startIdx + pageSize),
        page,
        totalPages,
    };
}

export function getFilteredTags(state: ImageDashState): DAL.TagWithCount[] {
    const res = state.tagsSearchTerm
        ? DAL.searchTagsWithCounts(state.tagsSearchTerm, state.tagsSortField, state.tagsSortDir)
        : DAL.getAllTagsWithCounts(state.tagsSortField, state.tagsSortDir);

    if (res.err || !res.tags) return [];

    if (state.tagsFilterMode === 'active') {
        return res.tags.filter((t) => t.image_count > 0);
    }
    if (state.tagsFilterMode === 'empty') {
        return res.tags.filter((t) => t.image_count === 0);
    }
    return res.tags;
}

export function getActiveNavTab(state: ImageDashState): ImageDashNavTab {
    const resolve = (view: ImageDashView): ImageDashNavTab => {
        switch (view) {
            case 'home':
            case 'import_from_message':
                return 'home';
            case 'tags':
            case 'tag_detail':
            case 'confirm_delete_tag':
                return 'tags';
            case 'recent':
                return 'recent';
            case 'image_detail':
            case 'confirm_delete_image':
                return state.previousView &&
                    state.previousView !== 'image_detail' &&
                    state.previousView !== 'confirm_delete_image'
                    ? resolve(state.previousView)
                    : 'recent';
        }
    };
    return resolve(state.view);
}

function buildNavRow(activeTab: ImageDashNavTab): ActionRowBuilder<ButtonBuilder> {
    const tabs: Array<{ id: string; label: string; tab: ImageDashNavTab }> = [
        { id: IMG_DASH_IDS.NAV_HOME, label: '🏠 Home', tab: 'home' },
        { id: IMG_DASH_IDS.NAV_TAGS, label: '🏷️ Tags', tab: 'tags' },
        { id: IMG_DASH_IDS.NAV_RECENT, label: '🖼️ Recent', tab: 'recent' },
    ];

    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        ...tabs.map(({ id, label, tab }) =>
            new ButtonBuilder()
                .setCustomId(id)
                .setLabel(label)
                .setStyle(activeTab === tab ? ButtonStyle.Primary : ButtonStyle.Secondary)
        ),
        new ButtonBuilder()
            .setCustomId(IMG_DASH_IDS.NAV_LOOKUP)
            .setLabel('🔎 Find')
            .setStyle(ButtonStyle.Secondary)
    );
}

function buildPaginationRow(page: number, totalPages: number): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(IMG_DASH_IDS.PG_FIRST)
            .setLabel('<<')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page <= 1),
        new ButtonBuilder()
            .setCustomId(IMG_DASH_IDS.PG_PREV)
            .setLabel('<')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page <= 1),
        new ButtonBuilder()
            .setCustomId(IMG_DASH_IDS.PG_INFO)
            .setLabel(`${page}/${totalPages}`)
            .setStyle(ButtonStyle.Primary),
        new ButtonBuilder()
            .setCustomId(IMG_DASH_IDS.PG_NEXT)
            .setLabel('>')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page >= totalPages),
        new ButtonBuilder()
            .setCustomId(IMG_DASH_IDS.PG_LAST)
            .setLabel('>>')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page >= totalPages)
    );
}

function buildHomeView(state: ImageDashState): ImageDashboardPayload {
    const statsRes = DAL.getImageStats();
    const stats = statsRes.stats ?? {
        totalImages: 0,
        totalTags: 0,
        activeTagCount: 0,
        emptyTagCount: 0,
    };

    const slots = getCommandSlotSummary();
    const tagsRes = DAL.getAllTagsWithCounts('image_count', 'ASC');
    const allTags = !tagsRes.err && tagsRes.tags ? tagsRes.tags : [];
    const emptyTags = allTags.filter((t) => t.image_count === 0);
    const lowTags = allTags.filter((t) => t.image_count > 0 && t.image_count < 20).slice(0, 5);

    const contribRes = DAL.getTopImageContributors(5);
    const contributors = !contribRes.err && contribRes.contributors ? contribRes.contributors : [];

    const container = new ContainerBuilder().setAccentColor(ACCENT_HOME);

    const headerLines = [
        '## 🖼️ Image & Tag Dashboard',
        `**${stats.totalImages.toLocaleString()}** images • **${stats.activeTagCount}** active \`/\` tag commands • **${stats.emptyTagCount}** empty tag${stats.emptyTagCount === 1 ? '' : 's'}`,
        `Slash command slots: **${slots.totalSlashCount} / ${slots.maxSlashCommands}** used (**${slots.remainingSlots}** available)`,
    ];
    if (slots.overflowTags.length > 0) {
        headerLines.push(
            `⚠️ Overflow tags (over 100 cap): ${slots.overflowTags.slice(0, 5).map((t) => `\`${t}\``).join(', ')}${slots.overflowTags.length > 5 ? ` +${slots.overflowTags.length - 5}` : ''}`
        );
    }

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(headerLines.join('\n') + formatStatusLine(state.statusMessage))
    );

    container.addSeparatorComponents(buildDivider());

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            '### 💡 Quick Tip: Right-Click Any Image or Video!\n' +
                '> Right-click **any** image, GIF link, or short video (≤ 15s) in chat → **Apps → Manage Image** to tag, retag, untag, delete, or **import** it (videos auto-convert to GIF)!'
        )
    );

    const needsLines: string[] = ['### 🌱 Needs Images'];
    if (emptyTags.length > 0) {
        needsLines.push(
            `Waiting for their 1st image to become a \`/\` command: ${emptyTags
                .slice(0, 10)
                .map((t) => `\`${t.name}\``)
                .join(', ')}${emptyTags.length > 10 ? ` (+${emptyTags.length - 10} more)` : ''}`
        );
    } else {
        needsLines.push('Every tag has at least 1 image! Create a new tag to add a new `/command`.');
    }

    if (lowTags.length > 0) {
        needsLines.push(
            `Smallest active tags: ${lowTags.map((t) => `\`/${t.name}\` (${t.image_count})`).join(', ')}`
        );
    }

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(needsLines.join('\n'))
    );

    if (contributors.length > 0) {
        const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
        const board = contributors
            .map((c, idx) => `${medals[idx] ?? '•'} ${formatUploader(c.member_id, c.username)} — **${c.image_count.toLocaleString()}**`)
            .join('\n');
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`### 🏆 Top Contributors\n${board}`)
        );
    }

    container.addSeparatorComponents(buildDivider());

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.HOME_ADD_IMAGE)
                .setLabel('➕ Add Image')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.HOME_NEW_TAG)
                .setLabel('🏷️ New Tag')
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.HOME_LOOKUP)
                .setLabel('🔎 Find Image')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.HOME_REFRESH)
                .setLabel('🔄 Refresh')
                .setStyle(ButtonStyle.Secondary)
        )
    );

    container.addActionRowComponents(buildNavRow('home'));

    return {
        components: [container],
        files: [],
        flags: MessageFlags.IsComponentsV2,
    };
}

function buildTagsView(state: ImageDashState): ImageDashboardPayload {
    const filtered = getFilteredTags(state);
    const { displayed, page, totalPages } = paginateItems(filtered, state.tagsPage);
    state.tagsPage = page;

    const container = new ContainerBuilder().setAccentColor(ACCENT_TAGS);

    const filterSummaryParts: string[] = [];
    if (state.tagsSearchTerm) {
        filterSummaryParts.push(`filter: \`${escapeText(state.tagsSearchTerm, 25)}\``);
    }
    if (state.tagsFilterMode !== 'all') {
        filterSummaryParts.push(`show: ${TAG_FILTER_LABELS[state.tagsFilterMode]}`);
    }
    filterSummaryParts.push(`${filtered.length} tag${filtered.length === 1 ? '' : 's'}`);

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `## 🏷️ Tags (${filterSummaryParts.join(' • ')})` + formatStatusLine(state.statusMessage)
        )
    );

    container.addSeparatorComponents(buildDivider());

    if (displayed.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent('*No tags match the current filter.*')
        );
    } else {
        for (const tag of displayed) {
            const isActive = tag.image_count > 0;
            const title = isActive ? `**/${escapeText(tag.name, 32)}**` : `**${escapeText(tag.name, 32)}** *(inactive)*`;
            const meta = isActive
                ? `${tag.image_count} ${tag.image_count === 1 ? 'image' : 'images'} • ${truncateText(formatTagDescription(tag), 55)}`
                : '0 images — add 1 image to activate slash command';

            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(`${title}\n-# ${escapeMarkdown(meta)}`)
                    )
                    .setButtonAccessory(
                        state.tagsRowMode === 'post'
                            ? new ButtonBuilder()
                                  .setCustomId(`${IMG_DASH_IDS.T_ROW_PREFIX}${tag.tag_id}`)
                                  .setLabel('🎲 Post')
                                  .setStyle(ButtonStyle.Success)
                                  .setDisabled(!isActive)
                            : new ButtonBuilder()
                                  .setCustomId(`${IMG_DASH_IDS.T_ROW_PREFIX}${tag.tag_id}`)
                                  .setLabel('📂 Open')
                                  .setStyle(ButtonStyle.Secondary)
                    )
            );
        }
    }

    container.addSeparatorComponents(buildDivider());

    const dirIcon = state.tagsSortDir === 'ASC' ? '▲' : '▼';
    const isPostMode = state.tagsRowMode === 'post';
    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.T_FILTER_MODAL)
                .setLabel(state.tagsSearchTerm ? '🔍 Filter*' : '🔍 Filter')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.T_SORT_FIELD)
                .setLabel(`Sort: ${TAG_SORT_LABELS[state.tagsSortField]} ${dirIcon}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.T_FILTER_MODE)
                .setLabel(`Show: ${TAG_FILTER_LABELS[state.tagsFilterMode]}`)
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.T_ROW_MODE)
                .setLabel(isPostMode ? 'Mode: 🎲 Post' : 'Mode: 📂 Open')
                .setStyle(isPostMode ? ButtonStyle.Primary : ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.T_NEW_TAG)
                .setLabel('➕ Tag')
                .setStyle(ButtonStyle.Success)
        )
    );

    if (totalPages > 1) {
        container.addActionRowComponents(buildPaginationRow(page, totalPages));
    }

    container.addActionRowComponents(buildNavRow('tags'));

    return {
        components: [container],
        files: [],
        flags: MessageFlags.IsComponentsV2,
    };
}

function buildTagDetailView(state: ImageDashState, isAdmin: boolean): ImageDashboardPayload {
    const tagRes =
        state.selectedTagId !== null ? DAL.findTagById(state.selectedTagId) : { tag: undefined };
    const tag = tagRes.tag;

    if (!tag) {
        state.view = 'tags';
        state.statusMessage = '⚠️ That tag no longer exists.';
        return buildTagsView(state);
    }

    const imagesRes = DAL.getImagesByTagId(tag.tag_id);
    const images = !imagesRes.err && imagesRes.images ? imagesRes.images : [];
    const { displayed, page, totalPages } = paginateItems(images, state.tagDetailPage);
    state.tagDetailPage = page;

    const isActive = images.length > 0;
    const container = new ContainerBuilder().setAccentColor(isActive ? ACCENT_TAGS : 0x95a5a6);

    const statusBadge = isActive
        ? `Active slash command: \`/${tag.name.toLowerCase()}\``
        : 'Inactive — add **1 image** to activate its slash command';

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `## 🏷️ ${isActive ? `/${escapeText(tag.name, 32)}` : escapeText(tag.name, 32)}\n` +
                `${statusBadge} • **${images.length}** ${images.length === 1 ? 'image' : 'images'}\n` +
                `Description: *${escapeText(formatTagDescription(tag), 100)}*` +
                formatStatusLine(state.statusMessage)
        )
    );

    container.addSeparatorComponents(buildDivider());

    if (displayed.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                '*No images in this tag yet.* Click **➕ Add Image** below to upload one and unlock `/' +
                    tag.name.toLowerCase() +
                    '`!'
            )
        );
    } else {
        for (const img of displayed) {
            const shortHash = img.hash_id.slice(0, 8);
            const meta = `\`${shortHash}${img.extension}\` • ${img.tag_count} tag${img.tag_count === 1 ? '' : 's'} • by ${formatUploader(img.added_by, img.uploader_username)}`;
            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(`**#${img.image_id}**\n-# ${meta}`)
                    )
                    .setButtonAccessory(
                        new ButtonBuilder()
                            .setCustomId(`${IMG_DASH_IDS.TD_ROW_PREFIX}${img.image_id}`)
                            .setLabel('⚙️ Manage')
                            .setStyle(ButtonStyle.Secondary)
                    )
            );
        }
    }

    container.addSeparatorComponents(buildDivider());

    const actions: ButtonBuilder[] = [];

    if (images.length > 0) {
        actions.push(
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.TD_POST_RANDOM)
                .setLabel('🎲 Post')
                .setStyle(ButtonStyle.Primary)
        );
    }

    actions.push(
        new ButtonBuilder()
            .setCustomId(IMG_DASH_IDS.TD_ADD_IMAGE)
            .setLabel('➕ Add Image')
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId(IMG_DASH_IDS.TD_EDIT_DESC)
            .setLabel('✏️ Edit Desc')
            .setStyle(ButtonStyle.Secondary)
    );

    if (isAdmin && images.length === 0) {
        actions.push(
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.TD_DELETE_CONFIRM)
                .setLabel('🗑️ Delete Tag')
                .setStyle(ButtonStyle.Danger)
        );
    }

    actions.push(
        new ButtonBuilder()
            .setCustomId(IMG_DASH_IDS.TD_BACK)
            .setLabel('← Tags')
            .setStyle(ButtonStyle.Secondary)
    );

    container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...actions));

    if (totalPages > 1) {
        container.addActionRowComponents(buildPaginationRow(page, totalPages));
    }

    container.addActionRowComponents(buildNavRow('tags'));

    return {
        components: [container],
        files: [],
        flags: MessageFlags.IsComponentsV2,
    };
}

function buildRecentView(state: ImageDashState): ImageDashboardPayload {
    const res = DAL.getRecentImages(50);
    const images = !res.err && res.images ? res.images : [];
    const { displayed, page, totalPages } = paginateItems(images, state.recentPage);
    state.recentPage = page;

    const container = new ContainerBuilder().setAccentColor(ACCENT_IMAGE);

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
            `## 🖼️ Recent Images (latest ${images.length})\n` +
                '> 💡 **Tip:** Right-click any image in chat → **Apps → Manage Image** to edit or import it!' +
                formatStatusLine(state.statusMessage)
        )
    );

    container.addSeparatorComponents(buildDivider());

    if (displayed.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent('*No images in the database yet.*')
        );
    } else {
        for (const img of displayed) {
            const tagsRes = DAL.getTagsForImage(img.image_id);
            const tagNames = !tagsRes.err && tagsRes.tags
                ? tagsRes.tags.map((t) => `\`${t.name}\``).join(', ')
                : '*none*';
            const shortHash = img.hash_id.slice(0, 8);
            const line1 = `**#${img.image_id}** — \`${shortHash}${img.extension}\``;
            const line2 = `Tags: ${tagNames || '*none*'} • by ${formatUploader(img.added_by, img.uploader_username)}`;

            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(`${line1}\n-# ${line2}`)
                    )
                    .setButtonAccessory(
                        new ButtonBuilder()
                            .setCustomId(`${IMG_DASH_IDS.R_ROW_PREFIX}${img.image_id}`)
                            .setLabel('⚙️ Manage')
                            .setStyle(ButtonStyle.Secondary)
                    )
            );
        }
    }

    container.addSeparatorComponents(buildDivider());

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.R_ADD_IMAGE)
                .setLabel('➕ Add Image')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.R_LOOKUP)
                .setLabel('🔎 Find by ID / Hash')
                .setStyle(ButtonStyle.Secondary)
        )
    );

    if (totalPages > 1) {
        container.addActionRowComponents(buildPaginationRow(page, totalPages));
    }

    container.addActionRowComponents(buildNavRow('recent'));

    return {
        components: [container],
        files: [],
        flags: MessageFlags.IsComponentsV2,
    };
}

function buildImageDetailView(
    state: ImageDashState,
    userCanDelete: boolean
): ImageDashboardPayload {
    const imgRes =
        state.selectedImageId !== null
            ? DAL.getImageWithMeta(state.selectedImageId)
            : { image: undefined };
    const image = imgRes.image;

    if (!image) {
        state.view = 'recent';
        state.statusMessage = '⚠️ That image no longer exists.';
        return buildRecentView(state);
    }

    const tagsRes = DAL.getTagsForImage(image.image_id);
    const tags = !tagsRes.err && tagsRes.tags ? tagsRes.tags : [];
    const tagsText =
        tags.length > 0 ? tags.map((t) => `\`/${t.name}\``).join(', ') : '*none*';

    const filename = `${image.hash_id}${image.extension}`;
    const hashedDir = global.image_dirs.get('hashed');
    const filePath = hashedDir ? path.resolve(hashedDir, filename) : null;
    const hasFile = Boolean(filePath && fs.existsSync(filePath));
    const files = hasFile && filePath ? [new AttachmentBuilder(filePath, { name: filename })] : [];

    const infoContent =
        `## 🖼️ Image #${image.image_id}\n` +
        `**Hash:** \`${image.hash_id}${image.extension}\`\n` +
        `**Uploader:** ${formatUploader(image.added_by, image.uploader_username)}\n` +
        `**Tags (${tags.length}):** ${tagsText}` +
        (hasFile ? '' : '\n-# ⚠️ Image file missing on disk') +
        formatStatusLine(state.statusMessage);

    const container = new ContainerBuilder().setAccentColor(ACCENT_IMAGE);

    if (hasFile) {
        container.addSectionComponents(
            new SectionBuilder()
                .addTextDisplayComponents(new TextDisplayBuilder().setContent(infoContent))
                .setThumbnailAccessory(
                    new ThumbnailBuilder().setURL(`attachment://${filename}`)
                )
        );
    } else {
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(infoContent));
    }

    container.addSeparatorComponents(buildDivider());

    container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.ID_ADD_TAGS)
                .setLabel('➕ Add Tags')
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.ID_RETAG)
                .setLabel('🔄 Retag')
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.ID_UNTAG)
                .setLabel('➖ Untag')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(tags.length === 0),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.ID_DELETE_CONFIRM)
                .setLabel('🗑️ Delete')
                .setStyle(ButtonStyle.Danger)
                .setDisabled(!userCanDelete),
            new ButtonBuilder()
                .setCustomId(IMG_DASH_IDS.ID_BACK)
                .setLabel('← Back')
                .setStyle(ButtonStyle.Secondary)
        )
    );

    if (!userCanDelete) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                '-# Only admins or the user who uploaded this image can delete it.'
            )
        );
    }

    container.addActionRowComponents(buildNavRow(getActiveNavTab(state)));

    return {
        components: [container],
        files,
        flags: MessageFlags.IsComponentsV2,
    };
}

function buildConfirmDeleteImageView(state: ImageDashState): ImageDashboardPayload {
    const imgRes =
        state.selectedImageId !== null
            ? DAL.getImageWithMeta(state.selectedImageId)
            : { image: undefined };
    const image = imgRes.image;

    if (!image) {
        state.view = 'recent';
        state.statusMessage = '⚠️ That image no longer exists.';
        return buildRecentView(state);
    }

    const willDeactivate = getTagsDeactivatedByDeletingImage(image.image_id);
    const lines = [
        `## ⚠️ Delete Image #${image.image_id}?`,
        `Hash: \`${image.hash_id}${image.extension}\``,
        `Uploader: ${formatUploader(image.added_by, image.uploader_username)}`,
        'The file will be moved to the trash directory and removed from the database.',
    ];

    if (willDeactivate.length > 0) {
        lines.push(
            `💤 **Heads up:** Deleting this image will drop ${willDeactivate.map((t) => `\`/${t}\``).join(', ')} to 0 images and deactivate ${willDeactivate.length === 1 ? 'its' : 'their'} slash command${willDeactivate.length === 1 ? '' : 's'}.`
        );
    }

    const container = new ContainerBuilder()
        .setAccentColor(ACCENT_DANGER)
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')))
        .addSeparatorComponents(buildDivider())
        .addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(IMG_DASH_IDS.ID_DELETE_EXECUTE)
                    .setLabel('🗑️ Confirm Delete')
                    .setStyle(ButtonStyle.Danger),
                new ButtonBuilder()
                    .setCustomId(IMG_DASH_IDS.ID_DELETE_CANCEL)
                    .setLabel('Cancel')
                    .setStyle(ButtonStyle.Secondary)
            )
        );

    return {
        components: [container],
        files: [],
        flags: MessageFlags.IsComponentsV2,
    };
}

function buildConfirmDeleteTagView(state: ImageDashState): ImageDashboardPayload {
    const tagRes =
        state.selectedTagId !== null ? DAL.findTagById(state.selectedTagId) : { tag: undefined };
    const tag = tagRes.tag;

    if (!tag) {
        state.view = 'tags';
        state.statusMessage = '⚠️ That tag no longer exists.';
        return buildTagsView(state);
    }

    const container = new ContainerBuilder()
        .setAccentColor(ACCENT_DANGER)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `## ⚠️ Delete Tag \`${escapeText(tag.name, 32)}\`?\nThis tag currently has 0 images and will be permanently removed.`
            )
        )
        .addSeparatorComponents(buildDivider())
        .addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(IMG_DASH_IDS.TD_DELETE_EXECUTE)
                    .setLabel('🗑️ Confirm Delete')
                    .setStyle(ButtonStyle.Danger),
                new ButtonBuilder()
                    .setCustomId(IMG_DASH_IDS.TD_DELETE_CANCEL)
                    .setLabel('Cancel')
                    .setStyle(ButtonStyle.Secondary)
            )
        );

    return {
        components: [container],
        files: [],
        flags: MessageFlags.IsComponentsV2,
    };
}

function buildImportFromMessageView(state: ImageDashState): ImageDashboardPayload {
    const name = state.pendingImportFilename ?? (state.pendingImportIsVideo ? 'video' : 'attached image');
    const durationText =
        state.pendingImportIsVideo && state.pendingImportDurationSec !== null
            ? ` (${state.pendingImportDurationSec.toFixed(1)}s video)`
            : state.pendingImportIsVideo
              ? ' (video)'
              : '';
    const heading = state.pendingImportIsVideo
        ? '## 🎞️ Convert Video & Import to Library'
        : '## 📥 Import Animated Image to Library';
    const body = state.pendingImportIsVideo
        ? `This message contains **${escapeText(name, 60)}**${durationText}.\nIt will be automatically converted to an animated GIF (≤ 8 MB) and added to the library!`
        : `This message contains **${escapeText(name, 60)}**, which isn't in the image database yet.\nAnimated images (GIF, WebP, or APNG) can be added and tagged (or used to create a brand-new \`/tag\` command)!`;
    const buttonLabel = state.pendingImportIsVideo ? '🎞️ Convert, Tag & Add' : '📥 Tag & Add Image';

    const container = new ContainerBuilder()
        .setAccentColor(ACCENT_IMAGE)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`${heading}\n${body}` + formatStatusLine(state.statusMessage))
        )
        .addSeparatorComponents(buildDivider())
        .addActionRowComponents(
            new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder()
                    .setCustomId(IMG_DASH_IDS.IMPORT_OPEN_MODAL)
                    .setLabel(buttonLabel)
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId(IMG_DASH_IDS.IMPORT_OPEN_HOME)
                    .setLabel('🏠 Open Dashboard')
                    .setStyle(ButtonStyle.Secondary)
            )
        );

    return {
        components: [container],
        files: [],
        flags: MessageFlags.IsComponentsV2,
    };
}

export function buildImageDashboardPayload(
    state: ImageDashState,
    options: { isAdmin: boolean; canDeleteSelectedImage: boolean }
): ImageDashboardPayload {
    switch (state.view) {
        case 'home':
            return buildHomeView(state);
        case 'tags':
            return buildTagsView(state);
        case 'tag_detail':
            return buildTagDetailView(state, options.isAdmin);
        case 'recent':
            return buildRecentView(state);
        case 'image_detail':
            return buildImageDetailView(state, options.canDeleteSelectedImage);
        case 'confirm_delete_image':
            return buildConfirmDeleteImageView(state);
        case 'confirm_delete_tag':
            return buildConfirmDeleteTagView(state);
        case 'import_from_message':
            return buildImportFromMessageView(state);
    }
}
