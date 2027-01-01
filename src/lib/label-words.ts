/** In the text box a person sees [Item name], the design keeps {{name}}. */
import { FIELD_VARIABLES, VARIABLE_LABEL } from "./label-settings";

export const friendlyTemplate = (t: string) => FIELD_VARIABLES.reduce((s, v) => s.replaceAll(v, `[${VARIABLE_LABEL[v]}]`), t.replace(/\{\{\s*(\w+)\s*\}\}/g, "{{$1}}"));
export const rawTemplate = (t: string) => FIELD_VARIABLES.reduce((s, v) => s.replaceAll(`[${VARIABLE_LABEL[v]}]`, v), t);
