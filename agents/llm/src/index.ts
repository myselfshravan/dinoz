import { LlmAgent } from './LlmAgent.ts';

const apiKey = process.env.GROQ_API_KEY;
if (apiKey === undefined || apiKey.length === 0) {
  throw new Error('GROQ_API_KEY must be set before starting the LLM agent.');
}

new LlmAgent(apiKey);
