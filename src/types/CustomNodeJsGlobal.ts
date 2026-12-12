import { Server } from "./Server";
import { Snowflake } from "discord.js";
import { Tag } from "./Tag";

export interface CustomNodeJsGlobal {
    servers: Map<string, Server>;
    commandTypes: Array<string>;
    commandTypeDesc: Map<string, string>;
    commandTypeColor: Map<string, number>;
    audio_dirs: Map<string, string>;
    image_dirs: Map<string, string>;
    img_resp_to_tag: Map<Snowflake, Tag>;
    img_resp_to_tag_order: Array<Snowflake>;
    img_resp_to_tag_max_len: number;
    clip_length: number;
}

/* eslint-disable no-var */
declare global {
    var servers: CustomNodeJsGlobal["servers"];
    var commandTypes: CustomNodeJsGlobal["commandTypes"];
    var commandTypeDesc: CustomNodeJsGlobal["commandTypeDesc"];
    var commandTypeColor: CustomNodeJsGlobal["commandTypeColor"];
    var audio_dirs: CustomNodeJsGlobal["audio_dirs"];
    var image_dirs: CustomNodeJsGlobal["image_dirs"];
    var img_resp_to_tag: CustomNodeJsGlobal["img_resp_to_tag"];
    var img_resp_to_tag_order: CustomNodeJsGlobal["img_resp_to_tag_order"];
    var img_resp_to_tag_max_len: CustomNodeJsGlobal["img_resp_to_tag_max_len"];
    var clip_length: CustomNodeJsGlobal["clip_length"];
}
/* eslint-enable no-var */