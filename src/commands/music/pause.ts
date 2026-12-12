import {
    ChatInputCommandInteraction,
    GuildMember,
    MessageFlags,
    SlashCommandBuilder,
} from 'discord.js';

export const data = new SlashCommandBuilder()
    .setName('pause')
    .setDescription('Pauses the currently playing song.');

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!interaction.guildId || !(interaction.member instanceof GuildMember)) {
        await interaction.reply({
            content: 'This command can only be used inside a server.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const server = global.servers.get(interaction.guildId);
    if (!server) {
        await interaction.reply({
            content: 'Server audio state is not initialized.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    const vc = interaction.member.voice.channel;
    if (!vc) {
        await interaction.reply({
            content: "You are not in a voice channel. I'm not going to listen to you.",
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    if (server.audioPlayer === undefined) {
        await interaction.reply({
            content: 'No audio is playing. You must be hearing things.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    server.audioPlayer.pause();
    await interaction.reply('Paused.');
}
