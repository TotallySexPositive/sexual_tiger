import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { VoiceConnectionStatus } from '@discordjs/voice';
import * as UTIL from '../../utils';


export const data = new SlashCommandBuilder()
    .setName('stop')
    .setDescription("Stops any playing audio and empties the queue.");

export async function execute(interaction) {
    var server = global.servers.get(interaction.guildId);
    if (!server) {
        return interaction.reply({ content: "This command can only be used in a server.", flags: MessageFlags.Ephemeral });
    }

    let vc = interaction.member.voice.channel;

    if (!vc) {
        return interaction.reply({ content: "You are not in a voice channel. I'm not going to listen to you.", flags: MessageFlags.Ephemeral });
    }

    if (server.voiceConnection != null) {
        server.song_queue.length = 0;
        server.current_song = null;
        if (server.audioPlayer === undefined) {
            UTIL.resetPresence(interaction.client);
            await interaction.reply({ content: "No audio is playing. You must be hearing things.", flags: MessageFlags.Ephemeral });
        } else {
            server.audioPlayer.removeAllListeners();
            server.audioPlayer.stop(true);
            server.audioPlayer = undefined;
            if (server.voiceConnection.state?.status !== VoiceConnectionStatus.Destroyed) {
                server.voiceConnection.destroy();
            }
            server.voiceConnection = undefined;
            UTIL.resetPresence(interaction.client);
            await interaction.reply({ content: "Stopped.", flags: MessageFlags.Ephemeral });
        }
    } else {
        await interaction.reply({ content: "No audio is playing. You must be hearing things.", flags: MessageFlags.Ephemeral });
    }
}
