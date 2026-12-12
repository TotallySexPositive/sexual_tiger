import {
    ChatInputCommandInteraction,
    SlashCommandBuilder,
} from 'discord.js';
import * as UTIL from '../../utils';

export const data = new SlashCommandBuilder()
    .setName('peter')
    .setDescription('Post an image to trigger Peter.');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    await interaction.deferReply();
    await UTIL.postRandomImageByTag(interaction, 'peter');
}
