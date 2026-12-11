import { SlashCommandBuilder } from 'discord.js';
import path from 'node:path';

const auth = require(path.resolve('auth.json'));
const giphy = require('giphy-api')(auth.giphy);

export const data = new SlashCommandBuilder()
    .setName('gif')
    .setDescription('Grab a random image from Giphy with the specified tags, or completely random if no tags')
    .addStringOption(opt => opt
        .setName('tags')
        .setDescription('Search tags for the gif')
        .setRequired(false));

export async function execute(interaction) {
    const tags = interaction.options.getString('tags');
    await interaction.deferReply();

    try {
        const res = await giphy.random(tags || '');
        const url = res.data?.images?.original?.url || res.data?.image_original_url;

        if (!url) {
            return interaction.editReply("Couldn't find anything with those tags.");
        }

        const head = await fetch(url, { method: 'HEAD' });
        const bytes = Number(head.headers.get('content-length'));

        if (bytes && bytes <= 8388119) {
            return interaction.editReply({ files: [url] });
        }
        return interaction.editReply(url);
    } catch (err) {
        console.error(err);
        return interaction.editReply('Error while searching for gif.');
    }
}