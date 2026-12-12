import path from 'node:path';
import {
    ChatInputCommandInteraction,
    SlashCommandBuilder,
} from 'discord.js';

interface AuthConfig {
    giphy: string;
}

interface GiphyRandomResponse {
    data?: {
        images?: {
            original?: {
                url?: string;
            };
        };
        image_original_url?: string;
    };
}

interface GiphyClient {
    random(tag: string): Promise<GiphyRandomResponse>;
}

const auth = require(path.resolve('auth.json')) as AuthConfig;
const giphy = require('giphy-api')(auth.giphy) as GiphyClient;

export const data = new SlashCommandBuilder()
    .setName('gif')
    .setDescription('Grab a random image from Giphy with the specified tags, or completely random if no tags')
    .addStringOption((opt) =>
        opt
            .setName('tags')
            .setDescription('Search tags for the gif')
            .setRequired(false)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    const tags = interaction.options.getString('tags');
    await interaction.deferReply();

    try {
        const res = await giphy.random(tags || '');
        const url = res.data?.images?.original?.url || res.data?.image_original_url;

        if (!url) {
            await interaction.editReply("Couldn't find anything with those tags.");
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
