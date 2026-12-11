import { SlashCommandBuilder } from 'discord.js';
import path from 'node:path';

const auth = require(path.resolve('auth.json'));
const giphy = require('giphy-api')(auth.giphy);

export const data = new SlashCommandBuilder()
    .setName('gifs')
    .setDescription('Grab a random image from Giphy with the requested search terms')
    .addStringOption(opt => opt
        .setName('search')
        .setDescription('Words to search for')
        .setRequired(true));

export async function execute(interaction) {
    const search = interaction.options.getString('search');
    await interaction.deferReply();

    try {
        const res = await giphy.search({
            q: search,
            limit: 1,
            offset: Math.floor(Math.random() * 200) + 1,
        });

        const url = res.data?.[0]?.images?.original?.url;
        if (!url) {
            return interaction.editReply("Couldn't find anything with those terms.");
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