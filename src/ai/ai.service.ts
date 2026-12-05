import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';

@Injectable()
export class AiService {
  readonly client = new OpenAI({
    baseURL: process.env.AI_BASE_URL || 'http://localhost:11435/v1',
    apiKey: process.env.AI_API_KEY || 'ollama',
    timeout: 120_000,
    maxRetries: 1,
  });

  readonly chatModel = process.env.CHAT_MODEL || 'llama3.1:8b';
}
