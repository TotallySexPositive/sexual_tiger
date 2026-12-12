import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChatInputCommandInteraction,
    ComponentType,
    ContainerBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags,
    SeparatorBuilder,
    SeparatorSpacingSize,
    SlashCommandBuilder,
    TextDisplayBuilder,
} from 'discord.js';
import { isInt } from 'validator';
import { XKCD, type XKCDResult } from '@ffflorian/xkcdjs';

const xkcd = new XKCD();

function buildComicContainer(response: XKCDResult, randomDisabled = false): ContainerBuilder {
    const randomColor = Math.floor(Math.random() * 0xffffff);

    const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId('xkcd_random')
            .setLabel('Random')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(randomDisabled),
        new ButtonBuilder()
            .setLabel('Explain XKCD')
            .setURL(`https://www.explainxkcd.com/wiki/index.php/${response.num}`)
            .setStyle(ButtonStyle.Link)
    );

    return new ContainerBuilder()
        .setAccentColor(randomColor)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`## #${response.num}: ${response.title}`)
        )
        .addMediaGalleryComponents(
            new MediaGalleryBuilder().addItems(
                new MediaGalleryItemBuilder()
                    .setURL(response.img)
                    .setDescription(response.alt)
            )
        )
        .addSeparatorComponents(
            new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small)
        )
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(`-# ${response.alt}`)
        )
        .addActionRowComponents(buttons);
}

export const data = new SlashCommandBuilder()
    .setName('xkcd')
    .setDescription('Grab an XKCD image')
    .addStringOption((opt) =>
        opt
            .setName('comic_id')
            .setDescription('Specific comic ID to fetch. Omit for latest. ? for random')
            .setRequired(false)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const comicId = interaction.options.getString('comic_id');
    await interaction.deferReply();

    let currentComic: XKCDResult;
    try {
        if (comicId === '?') {
            currentComic = await xkcd.api.getRandom();
        } else if (comicId && isInt(comicId)) {
            currentComic = await xkcd.api.getByIndex(Number(comicId));
        } else if (comicId === null) {
            currentComic = await xkcd.api.getLatest();
        } else {
            await interaction.editReply({
                flags: MessageFlags.IsComponentsV2,
                components: [
                    new TextDisplayBuilder().setContent('Please provide a valid comic ID, `?` for random, or leave it blank for the latest.'),
                ],
            });
            return;
        }
    } catch {
        await interaction.editReply({
            flags: MessageFlags.IsComponentsV2,
            components: [
                new TextDisplayBuilder().setContent('Could not fetch that XKCD comic.'),
            ],
        });
        return;
    }

    const message = await interaction.editReply({
        flags: MessageFlags.IsComponentsV2,
        components: [buildComicContainer(currentComic)],
    });

    // Listen for clicks on the Random button for 5 minutes
    const collector = message.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: 300_000,
    });

    collector.on('collect', async (btnInteraction) => {
        if (btnInteraction.customId !== 'xkcd_random') return;

        await btnInteraction.deferUpdate();
        try {
            currentComic = await xkcd.api.getRandom();
            await btnInteraction.editReply({
                flags: MessageFlags.IsComponentsV2,
                components: [buildComicContainer(currentComic)],
            });
        } catch {
            // Silently keep the current comic if the API hiccups
        }
    });

    // Disable only the Random button once the collector expires (Explain link stays active)
    collector.on('end', async () => {
        try {
            await interaction.editReply({
                flags: MessageFlags.IsComponentsV2,
                components: [buildComicContainer(currentComic, true)],
            });
        } catch {
            // Ignore if the message was deleted
        }
    });
}
