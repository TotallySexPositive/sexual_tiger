import { Server } from "./types/Server";
import { execute as build_table } from "./commands/admin/build_table";
import { handleSearchButton, handleSearchSelect, handleSearchModal } from "./commands/music/search";
import { handlePlaylistListButton, handlePlaylistListSelect, handlePlaylistListModal } from "./commands/music/playlist/list";
import { handleQueueButton, handleQueueModal } from "./commands/music/queue";
import { handlePlayButton, handlePlayModal } from "./commands/music/play";
import { handleDownloadButton, handleDownloadModal } from "./commands/music/download";
import { handleVolumeButton, handleVolumeModal } from "./commands/music/volume";
import {
    handleDashboardButton,
    handleDashboardModal,
    handleDashboardSelect,
} from "./commands/music/dashboard";
import {
    handleImageDashboardButton,
    handleImageDashboardModal,
    handleImageDashboardSelect,
} from "./commands/fun/images";
import { handleClipButton, handleClipModal } from "./commands/music/clip";
import {
    getMessageContextCommand,
    getSlashCommand,
    loadAllCommands,
    syncGuildCommands,
} from "./command_registry";
const path = require("path");
const fs = require("fs");
import { Client, GatewayIntentBits, ChannelType, MessageFlags } from 'discord.js';
const Sanitize = require('sanitize-filename');
const auth = require(path.resolve('auth.json'));
const config = require(path.resolve('configure.json'));
import * as UTIL from "./utils.js";

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.MessageContent
    ]
});

import { CustomNodeJsGlobal } from "./types/CustomNodeJsGlobal";
import { Snowflake } from "discord.js";
import { Tag } from "./types/Tag";

declare const global: CustomNodeJsGlobal;
global.servers = new Map();
global.commandTypes = ["admin", "fun", "misc", "music"];
global.commandTypeDesc = new Map();
global.commandTypeDesc.set("admin", "Admin controls to assist in maintaining the bot.");
global.commandTypeDesc.set("fun", "Random shit that lets you express yourself.");
global.commandTypeDesc.set("misc", "Random shit that may or may not be worth using");
global.commandTypeDesc.set("music", "Lets you play music and interact with music things");

global.commandTypeColor = new Map();
global.commandTypeColor.set("admin", 13632027);
global.commandTypeColor.set("fun", 12390624);
global.commandTypeColor.set("misc", 1);
global.commandTypeColor.set("music", 5301186);

global.audio_dirs = new Map();
global.audio_dirs.set("tmp", path.resolve("audio", "tmp"));
global.audio_dirs.set("hashed", path.resolve("audio", "hashed"));
global.audio_dirs.set("stored", path.resolve("audio", "stored"));
global.audio_dirs.set("uploaded", path.resolve("audio", "uploaded"));

global.image_dirs = new Map();
global.image_dirs.set("tmp", path.resolve("images", "tmp"));
global.image_dirs.set("hashed", path.resolve("images", "hashed"));
global.image_dirs.set("trash", path.resolve("images", "trash"));

global.img_resp_to_tag = new Map<Snowflake, Tag>();
global.img_resp_to_tag_order = [];
global.img_resp_to_tag_max_len = 100;
global.clip_length = 30;

const required_folders = [
    path.resolve("audio"),
    path.resolve("audio", "tmp"),
    path.resolve("audio", "hashed"),
    path.resolve("audio", "stored"),
    path.resolve("audio", "uploaded"),
    path.resolve("images"),
    path.resolve("images", "tmp"),
    path.resolve("images", "hashed"),
    path.resolve("images", "trash"),
];

required_folders.forEach(function (dir) {
    if (!fs.existsSync(dir)) {
        console.log(`Created missing directory: ${dir}`);
        fs.mkdirSync(dir);
    }
});

build_table();
loadAllCommands();
UTIL.updateCommandList();

client.on('clientReady', async () => {
    console.log(`Logged in as ${client.user?.tag}`);
    UTIL.resetPresence(client);

    const sync = await syncGuildCommands(client, { clearGlobal: true });
    console.log(
        `Synced commands (${sync.activeCount} active tag commands, ${sync.syncedGuilds} guild(s))`
    );

    for (const guild of client.guilds.cache.values()) {
        global.servers.set(guild.id, new Server());
        try {
            const members = await guild.members.fetch();
            UTIL.updateMembersList(members);
        } catch (e) { console.error(e); }
    }
});

client.on('interactionCreate', async interaction => {
    if (interaction.isChatInputCommand()) {
        const command = getSlashCommand(interaction.commandName);
        if (!command) return;

        try {
            await command.execute(interaction);
        } catch (error) {
            console.error(error);
            if (interaction.deferred || interaction.replied) {
                await interaction.editReply({ content: 'An error occurred.' }).catch(() => {});
            } else {
                await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
            }
        }
    } else if (interaction.isMessageContextMenuCommand()) {
        const command = getMessageContextCommand(interaction.commandName);
        if (!command) return;

        try {
            await command.execute(interaction);
        } catch (error) {
            console.error(error);
            if (interaction.deferred || interaction.replied) {
                await interaction.editReply({ content: 'An error occurred.' }).catch(() => {});
            } else {
                await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
            }
        }
    } else if (interaction.isButton() && interaction.customId.startsWith('search_')) {
        try {
            await handleSearchButton(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isButton() && interaction.customId.startsWith('playlist_list_')) {
        try {
            await handlePlaylistListButton(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isButton() && interaction.customId.startsWith('play_')) {
        try {
            await handlePlayButton(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('search_')) {
        try {
            await handleSearchSelect(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('playlist_list_')) {
        try {
            await handlePlaylistListSelect(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('search_')) {
        try {
            await handleSearchModal(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('playlist_list_')) {
        try {
            await handlePlaylistListModal(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('play_')) {
        try {
            await handlePlayModal(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isButton() && interaction.customId.startsWith('queue_')) {
        try {
            await handleQueueButton(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('queue_')) {
        try {
            await handleQueueModal(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isButton() && interaction.customId.startsWith('download_')) {
        try {
            await handleDownloadButton(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('download_')) {
        try {
            await handleDownloadModal(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', ephemeral: true }).catch(() => {});
        }
    } else if (interaction.isButton() && interaction.customId.startsWith('volume_')) {
        try {
            await handleVolumeButton(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('volume_')) {
        try {
            await handleVolumeModal(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    } else if (interaction.isButton() && interaction.customId.startsWith('dash_')) {
        try {
            await handleDashboardButton(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('dash_')) {
        try {
            await handleDashboardSelect(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('dash_')) {
        try {
            await handleDashboardModal(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    } else if (interaction.isButton() && interaction.customId.startsWith('imgdash_')) {
        try {
            await handleImageDashboardButton(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    } else if (interaction.isStringSelectMenu() && interaction.customId.startsWith('imgdash_')) {
        try {
            await handleImageDashboardSelect(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('imgdash_')) {
        try {
            await handleImageDashboardModal(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    } else if (interaction.isButton() && interaction.customId.startsWith('clip_')) {
        try {
            await handleClipButton(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    } else if (interaction.isModalSubmit() && interaction.customId.startsWith('clip_')) {
        try {
            await handleClipModal(interaction);
        } catch (error) {
            console.error(error);
            await interaction.reply({ content: 'An error occurred.', flags: MessageFlags.Ephemeral }).catch(() => {});
        }
    }
});

client.on('guildMemberAdd', member => {
    const channel = member.guild.channels.cache.find(
        ch => ch.name === 'general' && ch.type === ChannelType.GuildText
    ) as any;
    if (!channel) return;
    channel.send(`Welcome to the server, ${member}`);
});

client.login(auth.token);
