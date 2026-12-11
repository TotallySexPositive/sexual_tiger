import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import type { ChatInputCommandInteraction } from 'discord.js';
import { VoiceConnectionStatus } from '@discordjs/voice';
import * as UTIL from "../../utils";
import { CustomNodeJsGlobal } from "../../types/CustomNodeJsGlobal";
declare const global: CustomNodeJsGlobal;

export const data = new SlashCommandBuilder()
    .setName('fuckoff')
    .setDescription("Removes the bot from the voice channel at all costs");

export async function execute(interaction: ChatInputCommandInteraction) {
    const server = interaction.guildId ? global.servers.get(interaction.guildId) : undefined;

    if (!server) {
        await interaction.reply({ content: "No, You Fuck Off!", flags: MessageFlags.Ephemeral });
        return;
    }

    if (server.voiceConnection != null) {
        server.song_queue.length = 0;
        server.current_song = null;
        if (server.audioPlayer) {
            server.audioPlayer.removeAllListeners();
            server.audioPlayer.stop(true);
            server.audioPlayer = undefined;
        }
        if (server.voiceConnection.state?.status !== VoiceConnectionStatus.Destroyed) {
            server.voiceConnection.destroy();
        }
        server.voiceConnection = undefined;
        UTIL.resetPresence(interaction.client);
        await interaction.reply(":cry:");
    } else {
        await interaction.reply({ content: "No, You Fuck Off!", flags: MessageFlags.Ephemeral });
    }
}
