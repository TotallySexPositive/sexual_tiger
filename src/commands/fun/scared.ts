import {
    ChatInputCommandInteraction,
    SlashCommandBuilder,
} from 'discord.js';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('scared')
    .setDescription('Post an image of anime scared.');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();
    await UTIL.postRandomImageByTag(interaction, 'scared');
}
