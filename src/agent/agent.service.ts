import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AiService } from '../ai/ai.service';
import { CalendarService, resolveTimeZone } from './calendar.service';
import { LangGraphAgentService } from './langgraph-agent.service';
import { AGENT_TOOLS, executeTool, ToolContext, ToolStep } from './tools';
import { SYSTEM_PROMPT } from './prompt';

const MAX_ITERATIONS = 5;

interface ChatMessage {
  role: string;
  content: string;
  tool_calls?: unknown;
  tool_call_id?: string;
}

interface ToolCallAccumulator {
  id: string;
  name: string;
  args: string;
  extra_content?: Record<string, unknown>;
  function_thought_signature?: string;
}

export type StreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'step'; step: ToolStep }
  | { type: 'done'; conversationId: string }
  | { type: 'error'; message: string };

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(
    private prisma: PrismaService,
    private ai: AiService,
    private calendar: CalendarService,
    private langgraph: LangGraphAgentService,
  ) {}

  private get engine() {
    return (process.env.AGENT_ENGINE || 'handrolled').toLowerCase();
  }

  private toolCtx(userId: string, timeZone?: string): ToolContext {
    return { prisma: this.prisma, userId, calendar: this.calendar, timeZone: resolveTimeZone(timeZone) };
  }

  private async openTurn(userId: string, message: string, conversationId?: string) {
    let convo = conversationId
      ? await this.prisma.conversation.findFirst({ where: { id: conversationId, userId } })
      : null;
    if (!convo) {
      convo = await this.prisma.conversation.create({
        data: { userId, title: message.slice(0, 60) },
      });
    }
    await this.prisma.message.create({
      data: { conversationId: convo.id, role: 'user', content: message },
    });
    return convo;
  }

  private async loadHistory(conversationId: string) {
    return this.prisma.message.findMany({
      where: { conversationId, role: { in: ['user', 'assistant'] } },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
  }

  async chat(userId: string, message: string, conversationId?: string, timeZone?: string) {
    const convo = await this.openTurn(userId, message, conversationId);
    const history = await this.loadHistory(convo.id);

    if (this.engine === 'langgraph') {
      const { answer, steps } = await this.langgraph.chat(userId, history, timeZone);
      await this.persistTurn(convo.id, answer, steps);
      return { conversationId: convo.id, answer, steps, engine: this.engine };
    }

    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      ...history.map((m) => ({ role: m.role, content: m.content })),
    ];

    const steps: ToolStep[] = [];
    for (let i = 0; i < MAX_ITERATIONS; i++) {
      const completion = await this.ai.client.chat.completions.create({
        model: this.ai.chatModel,
        temperature: 0.2,
        messages: messages as never,
        tools: AGENT_TOOLS,
      });

      const msg = completion.choices[0]?.message;
      if (!msg) break;

      if (msg.tool_calls?.length) {
        messages.push({ role: 'assistant', content: msg.content ?? '', tool_calls: msg.tool_calls });
        for (const call of msg.tool_calls) {
          if (call.type !== 'function') continue;
          const args = safeParseArgs(call.function.arguments);
          this.logger.log(`tool call: ${call.function.name}(${call.function.arguments})`);
          const result = await executeTool(call.function.name, args, this.toolCtx(userId, timeZone));
          steps.push({ tool: call.function.name, args, result });
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify(result),
          });
        }
        continue;
      }

      const answer = msg.content ?? '';
      await this.persistTurn(convo.id, answer, steps);
      return { conversationId: convo.id, answer, steps, engine: 'handrolled' };
    }

    const answer = 'I reached my step limit while working on that. Could you rephrase or split the request?';
    await this.persistTurn(convo.id, answer, steps);
    return { conversationId: convo.id, answer, steps, engine: 'handrolled' };
  }

  async *chatStream(userId: string, message: string, conversationId?: string, timeZone?: string): AsyncGenerator<StreamEvent> {
    try {
      const convo = await this.openTurn(userId, message, conversationId);
      const history = await this.loadHistory(convo.id);
      const messages: ChatMessage[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        ...history.map((m) => ({ role: m.role, content: m.content })),
      ];

      const steps: ToolStep[] = [];
      const registeredToolNames = new Set(AGENT_TOOLS.map((tool) => tool.function.name));
      let generatedCallKey = 0;
      for (let i = 0; i < MAX_ITERATIONS; i++) {
        const stream = await this.ai.client.chat.completions.create({
          model: this.ai.chatModel,
          temperature: 0.2,
          messages: messages as never,
          tools: AGENT_TOOLS,
          stream: true,
        });

        let content = '';
        let finishReason: string | null | undefined;
        const callsByKey = new Map<string, ToolCallAccumulator>();
        const keyByIndex = new Map<number, string>();
        let lastCallKey: string | undefined;

        for await (const chunk of stream) {
          const choice = chunk.choices[0];
          if (choice?.finish_reason) finishReason = choice.finish_reason;
          const delta = choice?.delta;
          if (!delta) continue;
          if (delta.content) {
            content += delta.content;
            yield { type: 'delta', text: delta.content };
          }
          for (const tc of delta.tool_calls ?? []) {
            const hasIndex = Number.isInteger(tc.index);
            const indexedKey = hasIndex ? keyByIndex.get(tc.index) : undefined;
            const previousKey = indexedKey ?? lastCallKey;
            const previousCall = previousKey ? callsByKey.get(previousKey) : undefined;
            const startsAnotherCall =
              !!tc.function?.name &&
              !!previousCall &&
              registeredToolNames.has(previousCall.name);
            const key =
              tc.id ||
              (indexedKey && !startsAnotherCall
                ? indexedKey
                : hasIndex
                  ? `index:${tc.index}:${generatedCallKey++}`
                  : lastCallKey && !startsAnotherCall
                    ? lastCallKey
                    : `stream:${generatedCallKey++}`);
            if (hasIndex) keyByIndex.set(tc.index, key);
            lastCallKey = key;

            const acc = callsByKey.get(key) ?? { id: '', name: '', args: '' };
            const extraContent = (tc as typeof tc & { extra_content?: Record<string, unknown> }).extra_content;
            const functionThoughtSignature = (
              tc.function as (typeof tc.function & { thought_signature?: string }) | undefined
            )?.thought_signature;
            if (tc.id) acc.id = tc.id;
            if (tc.function?.name) acc.name += tc.function.name;
            if (tc.function?.arguments) acc.args += tc.function.arguments;
            if (extraContent) acc.extra_content = { ...acc.extra_content, ...extraContent };
            if (functionThoughtSignature) acc.function_thought_signature = functionThoughtSignature;
            callsByKey.set(key, acc);
          }
        }

        if (finishReason === 'length') {
          this.logger.warn('LLM response truncated (finish_reason=length)');
          yield { type: 'error', message: 'The response was cut off by the model output limit. Please try again.' };
          return;
        }

        const calls = [...callsByKey.values()];
        if (calls.length) {
          messages.push({
            role: 'assistant',
            content,
            tool_calls: calls.map((c) => {
              const googleExtra = c.extra_content?.google;
              const googleFields =
                googleExtra && typeof googleExtra === 'object'
                  ? (googleExtra as Record<string, unknown>)
                  : {};
              const thoughtSignature =
                typeof googleFields.thought_signature === 'string'
                  ? googleFields.thought_signature
                  : c.function_thought_signature;
              const extraContent = {
                ...c.extra_content,
                ...(thoughtSignature
                  ? { google: { ...googleFields, thought_signature: thoughtSignature } }
                  : {}),
              };

              return {
                id: c.id,
                type: 'function',
                function: { name: c.name, arguments: c.args },
                ...(Object.keys(extraContent).length ? { extra_content: extraContent } : {}),
              };
            }),
          });
          for (const call of calls) {
            const args = safeParseArgs(call.args);
            this.logger.log(`tool call: ${call.name}(${call.args})`);
            const result = await executeTool(call.name, args, this.toolCtx(userId, timeZone));
            const step = { tool: call.name, args, result };
            steps.push(step);
            yield { type: 'step', step };
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
          }
          continue;
        }

        await this.persistTurn(convo.id, content, steps);
        yield { type: 'done', conversationId: convo.id };
        return;
      }

      const answer = 'I reached my step limit while working on that. Could you rephrase or split the request?';
      await this.persistTurn(convo.id, answer, steps);
      yield { type: 'delta', text: answer };
      yield { type: 'done', conversationId: convo.id };
    } catch (err) {
      this.logger.error((err as Error).message);
      yield { type: 'error', message: (err as Error).message };
    }
  }

  private async persistTurn(conversationId: string, answer: string, steps: ToolStep[]) {
    await this.prisma.message.create({ data: { conversationId, role: 'assistant', content: answer } });
    for (const step of steps) {
      await this.prisma.message.create({
        data: { conversationId, role: 'tool', content: JSON.stringify(step) },
      });
    }
  }

  conversations(userId: string) {
    return this.prisma.conversation.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, title: true, createdAt: true },
    });
  }

  async conversation(id: string, userId: string) {
    const convo = await this.prisma.conversation.findFirst({ where: { id, userId } });
    if (!convo) return null;
    const messages = await this.prisma.message.findMany({
      where: { conversationId: id },
      orderBy: { createdAt: 'asc' },
      select: { role: true, content: true },
    });
    return { ...convo, messages };
  }
}

function safeParseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || '{}');
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}
