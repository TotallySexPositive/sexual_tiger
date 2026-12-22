import {
    FileUploadBuilder,
    LabelBuilder,
    ModalBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    TextInputBuilder,
    TextInputStyle,
} from 'discord.js';
import type * as DAL from '../../../dal';
import { truncateText } from '../../../table_ui';
import { IMG_DASH_IDS } from './types';

function pickTagsForSelect(
    tags: DAL.TagWithCount[],
    options?: { excludeIds?: ReadonlySet<number>; prioritizeEmpty?: boolean; limit?: number }
): DAL.TagWithCount[] {
    const excludeIds = options?.excludeIds;
    const prioritizeEmpty = options?.prioritizeEmpty ?? true;
    const limit = options?.limit ?? 25;

    const filtered = excludeIds ? tags.filter((t) => !excludeIds.has(t.tag_id)) : [...tags];
    const sorted = filtered.sort((a, b) => {
        if (prioritizeEmpty) {
            const aEmpty = a.image_count === 0 ? 0 : 1;
            const bEmpty = b.image_count === 0 ? 0 : 1;
            if (aEmpty !== bEmpty) return aEmpty - bEmpty;
        }
        return a.name.localeCompare(b.name);
    });

    return sorted.slice(0, limit);
}

function buildTagSelectOption(tag: DAL.TagWithCount): StringSelectMenuOptionBuilder {
    const prefix = tag.image_count === 0 ? tag.name : `/${tag.name}`;
    const desc =
        tag.image_count === 0
            ? 'Needs 1 image to activate slash command'
            : `${tag.image_count} ${tag.image_count === 1 ? 'image' : 'images'}`;
    return new StringSelectMenuOptionBuilder()
        .setLabel(truncateText(prefix, 100))
        .setValue(tag.name)
        .setDescription(truncateText(desc, 100));
}

function buildOptionalTagSelectMenu(
    tags: DAL.TagWithCount[],
    placeholder: string
): StringSelectMenuBuilder {
    return new StringSelectMenuBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_TAG_SELECT)
        .setPlaceholder(truncateText(placeholder, 100))
        .setRequired(false)
        .setMaxValues(Math.min(10, tags.length))
        .addOptions(tags.map(buildTagSelectOption));
}

export function buildAddImageModal(
    allTags: DAL.TagWithCount[],
    presetTag?: DAL.Tag | null
): ModalBuilder {
    const labels: LabelBuilder[] = [];

    const fileUpload = new FileUploadBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_ADD_FILE)
        .setMinValues(1)
        .setMaxValues(1)
        .setRequired(false);

    labels.push(
        new LabelBuilder()
            .setLabel('Upload GIF / Short Video (≤ 15s, optional)')
            .setFileUploadComponent(fileUpload)
    );

    const urlInput = new TextInputBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_ADD_URL)
        .setPlaceholder('GIF, WebP, APNG, or video URL (≤ 15s → GIF)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    labels.push(
        new LabelBuilder()
            .setLabel('Or Paste Animated Image / Video URL')
            .setTextInputComponent(urlInput)
    );

    if (presetTag) {
        const csvInput = new TextInputBuilder()
            .setCustomId(IMG_DASH_IDS.INPUT_TAG_CSV)
            .setPlaceholder('e.g. hug, pat')
            .setValue(presetTag.name)
            .setStyle(TextInputStyle.Short)
            .setRequired(false);

        labels.push(
            new LabelBuilder()
                .setLabel('Tags (comma-separated)')
                .setTextInputComponent(csvInput)
        );
    } else {
        const dropdownTags = pickTagsForSelect(allTags, { prioritizeEmpty: true, limit: 25 });
        if (dropdownTags.length > 0) {
            labels.push(
                new LabelBuilder()
                    .setLabel('Quick-Pick Tags (optional)')
                    .setStringSelectMenuComponent(
                        buildOptionalTagSelectMenu(
                            dropdownTags,
                            'Select existing tag(s)...'
                        )
                    )
            );
        }

        const csvInput = new TextInputBuilder()
            .setCustomId(IMG_DASH_IDS.INPUT_TAG_CSV)
            .setPlaceholder('Any existing tags, comma-separated (e.g. hug, smug)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false);

        labels.push(
            new LabelBuilder()
                .setLabel('Or Type Existing Tags (comma-separated)')
                .setTextInputComponent(csvInput)
        );
    }

    const newTagInput = new TextInputBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_NEW_TAG)
        .setPlaceholder('e.g. hype (creates /hype immediately!)')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    labels.push(
        new LabelBuilder()
            .setLabel('New Tag Name (optional — creates /tag)')
            .setTextInputComponent(newTagInput)
    );

    const modalTitle = presetTag
        ? truncateText(`Add Animated Image to ${presetTag.name}`, 45)
        : 'Add Animated Image';

    return new ModalBuilder()
        .setCustomId(presetTag ? IMG_DASH_IDS.MODAL_ADD_IMAGE_TAG : IMG_DASH_IDS.MODAL_ADD_IMAGE)
        .setTitle(modalTitle)
        .addLabelComponents(...labels);
}

export function buildImportFromMessageModal(
    allTags: DAL.TagWithCount[],
    filename?: string | null
): ModalBuilder {
    const labels: LabelBuilder[] = [];
    const dropdownTags = pickTagsForSelect(allTags, { prioritizeEmpty: true, limit: 25 });

    if (dropdownTags.length > 0) {
        labels.push(
            new LabelBuilder()
                .setLabel('Quick-Pick Tags (optional)')
                .setStringSelectMenuComponent(
                    buildOptionalTagSelectMenu(dropdownTags, 'Select existing tag(s)...')
                )
        );
    }

    labels.push(
        new LabelBuilder()
            .setLabel('Or Type Existing Tags (comma-separated)')
            .setTextInputComponent(
                new TextInputBuilder()
                    .setCustomId(IMG_DASH_IDS.INPUT_TAG_CSV)
                    .setPlaceholder('e.g. hug, smug, dance')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
            )
    );

    labels.push(
        new LabelBuilder()
            .setLabel('New Tag Name (optional — creates /tag)')
            .setTextInputComponent(
                new TextInputBuilder()
                    .setCustomId(IMG_DASH_IDS.INPUT_NEW_TAG)
                    .setPlaceholder('e.g. hype (creates /hype immediately!)')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
            )
    );

    const title = filename ? truncateText(`Import ${filename}`, 45) : 'Import Image to Library';

    return new ModalBuilder()
        .setCustomId(IMG_DASH_IDS.MODAL_IMPORT_IMAGE)
        .setTitle(title)
        .addLabelComponents(...labels);
}

export function buildCreateTagModal(): ModalBuilder {
    const nameInput = new TextInputBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_CREATE_TAG_NAME)
        .setPlaceholder('e.g. hype (lowercase letters, numbers, _, -)')
        .setMaxLength(32)
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    const descInput = new TextInputBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_CREATE_TAG_DESC)
        .setPlaceholder('Optional description shown in Discord / menu')
        .setMaxLength(100)
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    return new ModalBuilder()
        .setCustomId(IMG_DASH_IDS.MODAL_CREATE_TAG)
        .setTitle('Create New Tag')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Tag Name (activates once it has 1+ image)')
                .setTextInputComponent(nameInput),
            new LabelBuilder()
                .setLabel('Slash Command Description (optional)')
                .setTextInputComponent(descInput)
        );
}

export function buildEditTagDescriptionModal(tag: DAL.Tag): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_EDIT_TAG_DESC)
        .setPlaceholder(`Default: Post an image of ${tag.name}.`)
        .setMaxLength(100)
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    if (tag.description) {
        input.setValue(tag.description.slice(0, 100));
    }

    return new ModalBuilder()
        .setCustomId(IMG_DASH_IDS.MODAL_EDIT_TAG_DESC)
        .setTitle(truncateText(`Edit Description: ${tag.name}`, 45))
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Slash Command Description (blank resets)')
                .setTextInputComponent(input)
        );
}

export function buildAddTagsToImageModal(
    allTags: DAL.TagWithCount[],
    currentTagIds: ReadonlySet<number>
): ModalBuilder {
    const labels: LabelBuilder[] = [];
    const available = pickTagsForSelect(allTags, {
        excludeIds: currentTagIds,
        prioritizeEmpty: true,
        limit: 25,
    });

    if (available.length > 0) {
        labels.push(
            new LabelBuilder()
                .setLabel('Pick Existing Tag(s) to Add')
                .setStringSelectMenuComponent(
                    buildOptionalTagSelectMenu(available, 'Select tag(s)...')
                )
        );
    }

    labels.push(
        new LabelBuilder()
            .setLabel('Or Type Existing Tags (comma-separated)')
            .setTextInputComponent(
                new TextInputBuilder()
                    .setCustomId(IMG_DASH_IDS.INPUT_TAG_CSV)
                    .setPlaceholder('e.g. dance, cheer')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
            )
    );

    labels.push(
        new LabelBuilder()
            .setLabel('New Tag Name (optional — creates /tag)')
            .setTextInputComponent(
                new TextInputBuilder()
                    .setCustomId(IMG_DASH_IDS.INPUT_NEW_TAG)
                    .setPlaceholder('e.g. vibing')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
            )
    );

    return new ModalBuilder()
        .setCustomId(IMG_DASH_IDS.MODAL_IMAGE_ADD_TAGS)
        .setTitle('Add Tags to Image')
        .addLabelComponents(...labels);
}

export function buildRetagImageModal(
    allTags: DAL.TagWithCount[],
    currentTags: DAL.Tag[]
): ModalBuilder {
    const labels: LabelBuilder[] = [];
    const dropdownTags = pickTagsForSelect(allTags, { prioritizeEmpty: true, limit: 25 });

    if (dropdownTags.length > 0) {
        labels.push(
            new LabelBuilder()
                .setLabel('Pick Replacement Tag(s)')
                .setStringSelectMenuComponent(
                    buildOptionalTagSelectMenu(dropdownTags, 'Select new tag(s)...')
                )
        );
    }

    const currentNames = currentTags.map((t) => t.name).join(', ');
    labels.push(
        new LabelBuilder()
            .setLabel('Or Type Replacement Tags (comma-separated)')
            .setTextInputComponent(
                new TextInputBuilder()
                    .setCustomId(IMG_DASH_IDS.INPUT_TAG_CSV)
                    .setPlaceholder(
                        truncateText(currentNames ? `Replaces: ${currentNames}` : 'e.g. smug, laugh', 100)
                    )
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
            )
    );

    labels.push(
        new LabelBuilder()
            .setLabel('New Tag Name (optional — creates /tag)')
            .setTextInputComponent(
                new TextInputBuilder()
                    .setCustomId(IMG_DASH_IDS.INPUT_NEW_TAG)
                    .setPlaceholder('e.g. reaction')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
            )
    );

    return new ModalBuilder()
        .setCustomId(IMG_DASH_IDS.MODAL_IMAGE_RETAG)
        .setTitle('Replace Tags on Image')
        .addLabelComponents(...labels);
}

export function buildUntagImageModal(currentTags: DAL.Tag[]): ModalBuilder {
    const labels: LabelBuilder[] = [];
    const selectTags = currentTags.slice(0, 25);

    const select = new StringSelectMenuBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_UNTAG_SELECT)
        .setPlaceholder('Select tag(s) to remove...')
        .setRequired(currentTags.length <= 25)
        .setMaxValues(Math.min(25, selectTags.length))
        .addOptions(
            selectTags.map((tag) =>
                new StringSelectMenuOptionBuilder()
                    .setLabel(truncateText(tag.name, 100))
                    .setValue(String(tag.tag_id))
            )
        );
    if (currentTags.length <= 25) {
        select.setMinValues(1);
    }

    labels.push(
        new LabelBuilder()
            .setLabel('Select Tag(s) to Remove')
            .setStringSelectMenuComponent(select)
    );

    if (currentTags.length > 25) {
        labels.push(
            new LabelBuilder()
                .setLabel('Or Type Tag Names to Remove (comma-separated)')
                .setTextInputComponent(
                    new TextInputBuilder()
                        .setCustomId(IMG_DASH_IDS.INPUT_UNTAG_CSV)
                        .setPlaceholder('e.g. oldtag, othertag')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(false)
                )
        );
    }

    return new ModalBuilder()
        .setCustomId(IMG_DASH_IDS.MODAL_IMAGE_UNTAG)
        .setTitle('Remove Tags from Image')
        .addLabelComponents(...labels);
}

export function buildLookupImageModal(): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_LOOKUP)
        .setPlaceholder('e.g. 42, a1b2c3d4, or message ID')
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(IMG_DASH_IDS.MODAL_LOOKUP)
        .setTitle('Find Image')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Image ID, Hash (or prefix), or Message ID')
                .setTextInputComponent(input)
        );
}

export function buildTagFilterModal(currentFilter?: string | null): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_TAG_FILTER)
        .setPlaceholder('Leave blank to show all tags...')
        .setStyle(TextInputStyle.Short)
        .setRequired(false);

    if (currentFilter) {
        input.setValue(currentFilter.slice(0, 4000));
    }

    return new ModalBuilder()
        .setCustomId(IMG_DASH_IDS.MODAL_TAG_FILTER)
        .setTitle('Filter Tags')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel('Tag Name (partial match)')
                .setTextInputComponent(input)
        );
}

export function buildImageDashPageJumpModal(
    currentPage: number,
    totalPages: number
): ModalBuilder {
    const input = new TextInputBuilder()
        .setCustomId(IMG_DASH_IDS.INPUT_PAGE_JUMP)
        .setPlaceholder(`1 - ${totalPages}`)
        .setValue(String(currentPage))
        .setStyle(TextInputStyle.Short)
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(IMG_DASH_IDS.MODAL_PAGE_JUMP)
        .setTitle('Jump to Page')
        .addLabelComponents(
            new LabelBuilder()
                .setLabel(`Page Number (1-${totalPages})`)
                .setTextInputComponent(input)
        );
}
