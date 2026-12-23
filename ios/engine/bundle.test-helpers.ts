import { engine } from './bundle';

type Answer = { ok: true; value: string } | { ok: false; kind: string; reason: string; message: string; existingId?: string };

const call = (name: string, args: unknown[]) => (engine[name] as (...a: unknown[]) => Answer)(...args);

export function answered(name: string, ...args: unknown[]) {
  const answer = call(name, args);
  return answer.ok ? JSON.parse(answer.value) : answer;
}

export function answeredText(name: string, ...args: unknown[]): string {
  return textOf(call(name, args));
}

export async function answeredTextLater(name: string, ...args: unknown[]): Promise<string> {
  return textOf(await (engine[name] as (...a: unknown[]) => Promise<Answer>)(...args));
}

const textOf = (answer: Answer) => (answer.ok ? answer.value : JSON.stringify(answer));
