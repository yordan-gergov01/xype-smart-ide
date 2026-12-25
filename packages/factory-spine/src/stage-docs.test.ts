import { agentPrompt } from 'factory-pack';
import { describe, expect, it } from 'vitest';

import { StageOutputError } from '#spine/errors.ts';
import {
  checkIntake,
  checkSpec,
  INTAKE_SECTIONS,
  riskGuess,
  SPEC_SECTIONS,
} from '#spine/stage-docs.ts';
import {
  SAMPLE_INTAKE,
  SAMPLE_QUESTIONS,
  SAMPLE_REJECT,
  SAMPLE_SPEC,
} from '#spine/testing/fake-agents.ts';

/** The sample project's documentation. */
const DOCS = ['README.md', 'docs/a.md'];
const PROPERTY = 'P1. For every x, f(f(x)) = f(x).';

describe('checkIntake', () => {
  it('accepts a complete document for each decision', () => {
    expect(() => {
      checkIntake(SAMPLE_INTAKE, 'accept', DOCS);
      checkIntake(SAMPLE_QUESTIONS, 'needs-info', DOCS);
      checkIntake(SAMPLE_REJECT, 'reject', DOCS);
      checkIntake(SAMPLE_INTAKE.replaceAll('\n', '\r\n'), 'accept', DOCS);
    }).not.toThrow();
  });

  it.each([
    ['accept', SAMPLE_INTAKE.replace('## Affected areas', '## Areas'), 'Affected areas'],
    ['accept', SAMPLE_INTAKE.replace('low: sample.', 'Not sure.'), 'risk guess'],
    ['needs-info', SAMPLE_QUESTIONS.replace('1. ', ''), 'numbered question'],
    ['reject', 'DECISION: reject\n', 'Reason'],
  ])('refuses an incomplete %s', (decision, text, why) => {
    expect(() => {
      checkIntake(text, decision, DOCS);
    }).toThrow(why);
  });

  it('refuses an answer that names none of the project’s documentation', () => {
    const check =
      (text: string, decision: string, docs = DOCS) =>
      () => {
        checkIntake(text.replace('`README.md`', 'I know it.'), decision, docs);
      };
    expect(check(SAMPLE_INTAKE, 'accept')).toThrow('read them first');
    expect(check(SAMPLE_QUESTIONS, 'needs-info')).toThrow('read them first');
    expect(check(SAMPLE_INTAKE, 'accept', [])).not.toThrow();
  });

  it('reads the ordinary ways agents write a band, and takes the higher of two', () => {
    const guess = (text: string): string => riskGuess(SAMPLE_INTAKE.replace('low: sample.', text));
    expect(guess('Low: a text.')).toBe('low');
    expect(guess('**Medium**: shared code.')).toBe('medium');
    expect(guess('low to high: depends.')).toBe('high');
    expect(guess('low: not a high traffic page.')).toBe('low');
  });

  it('reads the risk guess', () => {
    expect(riskGuess(SAMPLE_INTAKE)).toBe('low');
    expect(riskGuess(SAMPLE_INTAKE.replace('low:', 'high -'))).toBe('high');
  });
});

describe('checkSpec', () => {
  it('refuses criteria that would not count because they are indented', () => {
    for (const list of [
      'These must hold:\n\n  1. Given a.\n  2. Given b.',
      '1. Given a.\n  2. Given b.',
      '1. Given a.\n    2. Given b.',
    ]) {
      const spec = SAMPLE_SPEC.replace('1. Given a, when b, then c.', list);
      expect(() => {
        checkSpec(spec, 'high');
      }).toThrow(/indented numbered line/);
    }
  });

  const without = (text: string): string => SAMPLE_SPEC.replace(PROPERTY, text);

  it('accepts a complete spec, and no property with a reason at low risk only', () => {
    expect(() => {
      checkSpec(SAMPLE_SPEC, 'high');
      checkSpec(without('None: only a text changes.'), 'low');
    }).not.toThrow();
    expect(() => {
      checkSpec(without('None: only a text changes.'), 'medium');
    }).toThrow('required at medium risk');
    expect(() => {
      checkSpec(without('None'), 'low');
    }).toThrow('gives no reason');
  });

  it.each([
    ['## Acceptance criteria', '## Acceptance Criteria'],
    ['1. Given', '**1.** Given'],
    ['1. Given', '1) Given'],
    ['P1. For', '- **P1.** For'],
    ['## Scope\n', '## Scope\n\n- ```ts\n  x\n  ```\n'],
  ])('accepts the ordinary variant of %j: %j', (from, to) => {
    expect(() => {
      checkSpec(SAMPLE_SPEC.replace(from, to), 'high');
      checkSpec(without('None - само текст.'), 'low');
    }).not.toThrow();
  });

  it.each(SPEC_SECTIONS)('refuses a spec without "%s"', (name) => {
    expect(() => {
      checkSpec(SAMPLE_SPEC.replace(`## ${name}\n`, ''), 'low');
    }).toThrow(StageOutputError);
  });

  it('refuses criteria without numbers and a repeated section', () => {
    expect(() => {
      checkSpec(SAMPLE_SPEC.replace('1. Given', '- Given'), 'low');
    }).toThrow('numbered acceptance criterion');
    expect(() => {
      checkSpec(`${SAMPLE_SPEC}\n## Scope\n\nMore.\n`, 'low');
    }).toThrow('same section twice');
  });

  it('refuses a spec too long to read, and is fast on hostile lines', () => {
    expect(() => {
      checkSpec(`${SAMPLE_SPEC}${'\n'.repeat(400)}Fine.\n`, 'low');
    }).toThrow('longer than');
    const spaces = ' '.repeat(30_000);
    const started = Date.now();
    for (const line of [`## a${spaces}b`, `${spaces}x`, `-${spaces}x`, `\`\`\`${spaces}x`]) {
      expect(() => {
        checkSpec(`${line}\n`, 'low');
      }).toThrow(StageOutputError);
    }
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('takes a heading inside a code fence as text', () => {
    const fenced = '## Scope\n\n````markdown\n## Scope\n```\n## Problem\n````\n';
    expect(() => {
      checkSpec(SAMPLE_SPEC.replace('## Scope\n', fenced), 'low');
    }).not.toThrow();
    const hidden = `~~~\n## Properties\n\n${PROPERTY}\n~~~\n`;
    expect(() => {
      checkSpec(SAMPLE_SPEC.replace(`## Properties\n\n${PROPERTY}\n`, hidden), 'low');
    }).toThrow('Properties');
  });
});

describe('the prompts', () => {
  it('ask for exactly the sections the spine checks', () => {
    for (const name of Object.values(INTAKE_SECTIONS).flat()) {
      expect(agentPrompt('intake')).toContain(`\n## ${name}\n`);
    }
    for (const name of SPEC_SECTIONS) {
      expect(agentPrompt('spec-writer')).toContain(`\n## ${name}\n`);
    }
  });
});
