import { ChatInputCommandInteraction } from "discord.js";
import * as DAL from "../../../dal";

export const execute = async (interaction: ChatInputCommandInteraction): Promise<void> => {
    const name: string = interaction.options.getString("name", true);

    if (DAL.isInt(name)) {
        await interaction.reply({ content: "Tag names can not be Integers. Just because.", ephemeral: true });
        return;
    }

    if (name.includes(" ")) {
        await interaction.reply({ content: "Tag names must only be a single word.", ephemeral: true });
        return;
    }

    const { err } = DAL.createTag(name);

    if (err && err.message.includes("UNIQUE")) {
        await interaction.reply({ content: "That tag already exists.", ephemeral: true });
    } else if (err) {
        console.error(err);
        await interaction.reply({ content: `Sorry, ${interaction.user.username}, it seems something unexpected happened.`, ephemeral: true });
    } else {
        await interaction.reply(`The tag ${name} has been created!`);
    }
};