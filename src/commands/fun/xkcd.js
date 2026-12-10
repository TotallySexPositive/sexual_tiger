
import { SlashCommandBuilder } from 'discord.js';

import { EmbedBuilder } from 'discord.js';
import { isInt } from 'validator';
import {XKCD} from '@ffflorian/xkcdjs';
const xkcd = new XKCD();

export const data = new SlashCommandBuilder()
    .setName('xkcd')
    .setDescription("Grab a XKCD image")
    .addStringOption(opt => opt
        .setName('comic_id')
        .setDescription('Specific comic ID to fetch. Omit for latest. ? for random')
        .setRequired(false)
    )

export async function execute(interaction) {
    const comicId = interaction.options.getString('comic_id');
    await interaction.deferReply();

    if (comicId !== null) {
        if (comicId == "?"){
            xkcd.api.getRandom().then(response => {
                const embed = new EmbedBuilder()
                    .setColor('Random')
                    .setTitle(response.title)
                    .setImage(response.img)
                    .setFooter({ text: response.alt });
                interaction.editReply({ embeds: [embed] });
            });
        }
        else if (isInt(comicId)) {
            xkcd.api.getByIndex(comicId).then(response => {
                const embed = new EmbedBuilder()
                    .setColor('Random')
                    .setTitle(response.title)
                    .setImage(response.img)
                    .setFooter({ text: response.alt });
                interaction.editReply({ embeds: [embed] });
            });
        }
    }
    else {
        xkcd.api.getLatest().then(response => {
            const embed = new EmbedBuilder()
                    .setColor('Random')
                    .setTitle(response.title)
                    .setImage(response.img)
                    .setFooter({ text: response.alt });
                interaction.editReply({ embeds: [embed] });
        });
    }
}
