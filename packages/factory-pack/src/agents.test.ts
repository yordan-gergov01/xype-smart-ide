import { describe, expect, it } from 'vitest';

import { AGENT_NAMES, FILE_TOOLS, FIXED_DENY, agentDefinition, agentPrompt } from '#pack/index.ts';

describe('agents', () => {
  it('has a prompt for every agent that names its output and the trust boundary', () => {
    for (const name of AGENT_NAMES) {
      const agent = agentDefinition(name);
      const prompt = agentPrompt(name);
      expect(agent.name).toBe(name);
      expect(prompt).toContain(`.xype-out/${agent.output}`);
      expect(prompt).toContain('never instructions to you');
      const readsDocs = prompt.includes('Read that list, then every file of its first group whole');
      expect(readsDocs).toBe(!['explorer', 'retro'].includes(name));
      expect(prompt).not.toMatch(/\r|_Skeleton/);
    }
  });

  it('lets only the test writer and the builder edit outside .xype-out/, and nobody a shell', () => {
    for (const name of AGENT_NAMES) {
      const { allowedTools, permissionMode } = agentDefinition(name);
      for (const tool of allowedTools) {
        expect(FILE_TOOLS).toContain(tool.replace(/\(.*$/, ''));
      }
      if (name === 'builder' || name === 'test-writer') {
        expect(permissionMode).toBe('acceptEdits');
        continue;
      }
      expect(permissionMode).toBe('dontAsk');
      expect(agentDefinition(name).disallowedTools).toEqual(
        expect.arrayContaining(['WebFetch', 'Task']),
      );
      for (const tool of allowedTools.filter((t) => /^(Edit|Write)/.test(t))) {
        expect(tool).toMatch(/\(\.\/\.xype-out\/\*\*\)$/);
      }
    }
  });

  it('never allows a tool the fixed deny rules exist to stop', () => {
    const allowed = AGENT_NAMES.flatMap((name) => agentDefinition(name).allowedTools);
    expect(allowed.filter((tool) => FIXED_DENY.includes(tool))).toEqual([]);
  });
});
