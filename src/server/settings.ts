// Display settings kept inside a MurderSpace, in .muninn.json at its root,
// so they travel with the notes in source control.

import fs from 'node:fs/promises';
import path from 'node:path';
import { type SpaceSettings, type SpaceSettingsResponse, COMPLETED_TASK_STYLES, DEFAULT_SETTINGS } from '../shared/types.ts';

export const SETTINGS_FILE = '.muninn.json';

/** Reads .muninn.json. A missing file gives the defaults; a bad one gives the defaults and a warning. */
export async function readSettings(root: string): Promise<SpaceSettingsResponse> {
  let text: string;
  try {
    text = await fs.readFile(path.join(root, SETTINGS_FILE), 'utf8');
  } catch {
    return { settings: { ...DEFAULT_SETTINGS }, warnings: [] };
  }
  return parseSettings(text);
}

export function parseSettings(text: string): SpaceSettingsResponse {
  const settings: SpaceSettings = { ...DEFAULT_SETTINGS };
  const warnings: string[] = [];

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { settings, warnings: [`${SETTINGS_FILE} is not valid JSON: ${(err as Error).message}`] };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { settings, warnings: [`${SETTINGS_FILE} should hold a JSON object`] };
  }

  for (const [key, value] of Object.entries(raw)) {
    if (key === 'completedTasks') {
      if (COMPLETED_TASK_STYLES.includes(value)) settings.completedTasks = value;
      else warnings.push(`${SETTINGS_FILE}: "completedTasks" should be one of ${COMPLETED_TASK_STYLES.map((s) => `"${s}"`).join(', ')}`);
    } else {
      warnings.push(`${SETTINGS_FILE}: unknown setting "${key}"`);
    }
  }
  return { settings, warnings };
}
