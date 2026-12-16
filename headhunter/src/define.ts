// The shape of one of Harper's tools. A session calls them by name with JSON (session.ts).
import { z } from "zod";

export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
export type HarperTool = { name: string; description: string; inputSchema: z.ZodRawShape; handler: (args: any) => Promise<ToolResult> };

// What each field gives the handler. (z.infer of the whole object loses fields that only some
// desks have.)
type Args<S extends z.ZodRawShape> = { [K in keyof S]: S[K] extends { _output: infer O } ? O : never } & {};

export const tool = <S extends z.ZodRawShape>(name: string, description: string, inputSchema: S, handler: (args: Args<S>) => Promise<ToolResult>): HarperTool => ({ name, description, inputSchema, handler });
