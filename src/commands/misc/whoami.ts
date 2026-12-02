import { SlashCommandBuilder, EmbedBuilder } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import * as UTIL from "../../utils";

export const data = new SlashCommandBuilder()
    .setName('whoami')
    .setDescription("Displays some general information about the user.");

export async function execute(interaction: ChatInputCommandInteraction) {
    const author = interaction.user;
    const member = interaction.member as any;
    const is_admin: boolean = UTIL.isAdmin(member);

    const embed = new EmbedBuilder()
        .setTitle(member.displayName)
        .setThumbnail(author.displayAvatarURL())
        .setColor(0x5301b6)
        .addFields(
            { name: 'User ID',      value: author.id,                                                   inline: true },
            { name: 'Username',     value: author.username,                                             inline: true },
            { name: 'Admin',        value: is_admin ? '✅ Yes' : '❌ No',                               inline: true },
            { name: 'Nickname',     value: member.nickname ?? '*None*',                                 inline: true },
            { name: 'Display Name', value: member.displayName,                                          inline: true },
            { name: 'Server',       value: interaction.guild?.name ?? interaction.guildId ?? 'Unknown', inline: true },
        );

    await interaction.reply({ embeds: [embed] });
}
