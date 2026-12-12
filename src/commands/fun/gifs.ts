import path from 'node:path';
import {
    ChatInputCommandInteraction,
    SlashCommandBuilder,
} from 'discord.js';

interface AuthConfig {
    giphy: string;
}

interface GiphySearchResponse {
    data?: Array<{
        images?: {
            original?: {
                url?: string;
            };
        };
    }>;
}

interface GiphyClient {
    search(options: { q: string; limit: number; offset: number }): Promise<GiphySearchResponse>;
}

const auth = require(path.resolve('auth.json')) as AuthConfig;
const giphy = require('giphy-api')(auth.giphy) as GiphyClient;

export const data = new SlashCommandBuilder()
    .setName('gifs')
    .setDescription('Grab a random image from Giphy with the requested search terms')
    .addStringOption((opt) =>
        opt
            .setName('search')
            .setDescription('Words to search for')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const search = interaction.options.getString('search', true);
    await interaction.deferReply();

    try {
        const res = await giphy.search({
            q: search,
            limit: 1,
            offset: Math.floor(Math.random() * 200) + 1,
        });

        const url = res.data?.[0]?.images?.original?.url;
        if (!url) {
            await interaction.editReply("Couldn't find anything with those terms.");
            return;
        }

        const head = await fetch(url, { method: 'HEAD' });
        const bytes = Number(head.headers.get('content-length'));

        if (bytes && bytes <= 8388119) {
            await interaction.editReply({ files: [url] });
            return;
        }
        await interaction.editReply(url);
    } catch (err: unknown) {
        console.error(err);
        await interaction.editReply('Error while searching for gif.');
    }
}
