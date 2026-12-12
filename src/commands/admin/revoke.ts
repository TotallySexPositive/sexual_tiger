import {
    ChatInputCommandInteraction,
    MessageFlags,
    PermissionFlagsBits,
    SlashCommandBuilder,
} from 'discord.js';
import * as DAL from '../../dal';
import * as UTIL from '../../utils';

const SECURE_COMMANDS = ['revoke', 'grant'];

export const data = new SlashCommandBuilder()
    .setName('revoke')
    .setDescription("Revoke a user's access to a command.")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addUserOption((option) =>
        option
            .setName('user')
            .setDescription('The user to revoke access from')
            .setRequired(true)
    )
    .addStringOption((option) =>
        option
            .setName('command')
            .setDescription('The command name')
            .setRequired(true)
    );

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
    if (!(await UTIL.requireGuildAdmin(interaction))) {
        return;
    }

    if (!interaction.guildId) {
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

    const user = interaction.options.getUser('user', true);
    const str_command = interaction.options.getString('command', true);

    const { command } = DAL.findCommandByName(str_command);

    if (command === undefined) {
        await interaction.reply({ content: `${str_command} is not a valid command.` });
        return;
    }

    const user_is_super_admin = server.super_admins.includes(user.id);

    if (SECURE_COMMANDS.includes(command.command) && user_is_super_admin) {
        await interaction.reply({ content: 'You are not allowed to grant/revoke from super admins.' });
        return;
    }

    const { err: find_err, access } = DAL.findAccessByUserIdAndCommand(user.id, command.command);
    if (find_err) {
        console.log('Failed to find access for a command during revoke, oops');
        console.log(find_err);
    }
    if (access && !access.is_allowed) {
        await interaction.reply({ content: `That user already does not have access to the command, ${command.command}` });
        return;
    }

    const { err: revoke_err } = DAL.revokeAccessByUserIdAndCommand(user.id, command.command, interaction.user.id);
    if (revoke_err) {
        console.log(revoke_err);
        await interaction.reply({ content: `Something went wrong Error: ${revoke_err}` });
        return;
    }

    await interaction.reply({ content: `That user's access has been revoked for the command, ${command.command}` });
}
