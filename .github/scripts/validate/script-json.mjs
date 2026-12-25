// What a Script.json must look like.
//
// The rule behind every check here: all Servers must read the file the same
// way, and none may want to change it. A Server repairs whatever it does not
// like (a missing key gets a default, a stray one is dropped, a value of the
// wrong type is reset) and carries on without telling the user. So a mistake
// never shows as an error. It shows as a script that is quietly different from
// what was written.

import path from 'node:path';

import { decodeUtf8, describe, isObject, startsWithBom } from './text.mjs';

export const CONFIG_NAME = 'Script.json';
export const PLATFORMS = ['Windows', 'macOS', 'Linux'];

// A file of a script: a plain name, safe on every system.
export const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// The kinds of file a script may be. Only kinds that every Client release
// starts the same way, and that can be checked here, are allowed: releases
// differ on .zsh and on files without an extension, .py and .js need software
// that may not be on the machine, and an .exe cannot be checked at all.
const WINDOWS_KINDS = { '.bat': 'batch', '.cmd': 'batch', '.ps1': 'powershell' };
const POSIX_KINDS = { '.sh': 'shell' };
const KINDS_BY_PLATFORM = { Windows: WINDOWS_KINDS, macOS: POSIX_KINDS, Linux: POSIX_KINDS };

// How a file named under "Platforms" is checked: "batch", "powershell" or
// "shell". Undefined when the platform cannot start that kind of file.
export function kindOf(platform, fileName) {
  return KINDS_BY_PLATFORM[platform][path.extname(fileName).toLowerCase()];
}

// Every key a Server reads. A current Server adds any of the required ones that
// is missing and rewrites the file, so a sample must already carry them all.
const REQUIRED_KEYS = [
  'Name',
  'Description',
  'Colour',
  'Icon',
  'Weight',
  'Confirmation',
  'Enabled',
  'Timeout',
  'Platforms',
  'Arguments',
  'ConsoleFilter',
];
// Written only when they say something. Servers that do not know them keep them
// untouched and run the script the ordinary way.
const OPTIONAL_KEYS = ['ConfirmationStyle', 'Elevated'];
// From the format before 3.3.0. Servers migrate these and then delete them.
const LEGACY_KEYS = ['Path', 'Type', 'Style', 'LabelStyle'];
const CONSOLE_FILTER_KEYS = ['Mode', 'Pattern', 'Strip'];
const CONSOLE_FILTER_MODES = ['none', 'startsWith', 'includes', 'regex'];
const COLOUR_COUNT = 8;
const MINIMUM_TIMEOUT_MS = 5000;

function checkKeys(config, problems) {
  for (const key of Object.keys(config)) {
    if (LEGACY_KEYS.includes(key)) {
      problems.push(`"${key}" is from the old format; Servers delete it, use "Platforms" and "Colour"`);
    } else if (!REQUIRED_KEYS.includes(key) && !OPTIONAL_KEYS.includes(key)) {
      problems.push(`"${key}" is not a key any Server reads (is it misspelt?)`);
    }
  }
  for (const key of REQUIRED_KEYS) {
    if (!Object.hasOwn(config, key)) problems.push(`"${key}" is missing`);
  }
}

// Name, Description, Colour, Icon, Weight, Confirmation, Enabled and Timeout.
function checkPlainValues(config, problems) {
  const has = (key) => Object.hasOwn(config, key);
  if (has('Name')) {
    const name = config.Name;
    if (typeof name !== 'string' || name.trim() === '') {
      problems.push('"Name" must be text that is not empty; Servers would show the folder name instead');
    } else if (name !== name.trim() || /[\u0000-\u001f\u007f]/.test(name)) {
      problems.push('"Name" must be one line with no spaces at either end');
    }
  }
  if (has('Description') && typeof config.Description !== 'string') {
    problems.push('"Description" must be text; Servers would empty it');
  }
  if (has('Colour')) {
    const colour = config.Colour;
    if (!Number.isInteger(colour) || colour < 0 || colour >= COLOUR_COUNT) {
      problems.push(
        `"Colour" must be a whole number from 0 to ${COLOUR_COUNT - 1}, found ${describe(colour)}; Servers would use grey`
      );
    }
  }
  if (has('Icon')) {
    const icon = config.Icon;
    if (typeof icon !== 'string' || !/^[a-z0-9-]+$/.test(icon) || icon.startsWith('bi-')) {
      problems.push(
        `"Icon" must be a Bootstrap icon name in lower case without "bi-", such as "play-circle", found ${describe(icon)}`
      );
    }
  }
  if (has('Weight') && (typeof config.Weight !== 'number' || !Number.isFinite(config.Weight))) {
    problems.push(`"Weight" must be a number, found ${describe(config.Weight)}`);
  }
  for (const key of ['Confirmation', 'Enabled']) {
    if (has(key) && typeof config[key] !== 'boolean') {
      problems.push(`"${key}" must be true or false, found ${describe(config[key])}; Servers would use false`);
    }
  }
  if (has('Timeout')) {
    const timeout = config.Timeout;
    if (!Number.isInteger(timeout) || timeout < MINIMUM_TIMEOUT_MS) {
      problems.push(
        `"Timeout" must be a whole number of milliseconds, ${MINIMUM_TIMEOUT_MS} or more, found ${describe(timeout)}; Servers would use 15000`
      );
    }
  }
}

// "Platforms" and "Arguments" hold exactly one text value per platform.
function checkPlatformMap(config, key, problems) {
  if (!Object.hasOwn(config, key)) return;
  const map = config[key];
  if (!isObject(map)) {
    problems.push(`"${key}" must be an object with the keys ${PLATFORMS.join(', ')}`);
    return;
  }
  for (const platform of PLATFORMS) {
    if (!Object.hasOwn(map, platform) || typeof map[platform] !== 'string') {
      problems.push(`"${key}.${platform}" must be text (use "" for none)`);
    } else if (key === 'Arguments' && map[platform] !== map[platform].trim()) {
      problems.push(`"Arguments.${platform}" must not start or end with a space; Servers trim it`);
    }
  }
  for (const extra of Object.keys(map)) {
    if (!PLATFORMS.includes(extra)) {
      problems.push(`"${key}.${extra}" is not a platform; Servers drop it (use ${PLATFORMS.join(', ')})`);
    }
  }
}

// The files named under "Platforms". Whether they exist is checked by the
// caller, which knows what is in the folder.
function checkPlatformFiles(platforms, problems) {
  const files = PLATFORMS.map((platform) => platforms[platform]);
  if (files.every((file) => file === '')) {
    problems.push('"Platforms" names no file at all, so the script cannot run anywhere');
  }
  for (const platform of PLATFORMS) {
    const file = platforms[platform];
    if (typeof file !== 'string' || file === '') continue;
    // A plain name is also what every Server normalises a path to, so nothing
    // is left for them to rewrite.
    if (!FILE_NAME.test(file)) {
      problems.push(
        `"Platforms.${platform}" must be the plain name of a file in this folder (letters, digits, dot, dash, underscore), found ${describe(file)}`
      );
    } else if (!kindOf(platform, file)) {
      const allowed = Object.keys(KINDS_BY_PLATFORM[platform]).join(', ');
      problems.push(
        `"Platforms.${platform}" is ${describe(file)}, but on ${platform} only ${allowed} files are started the same way by every Client release`
      );
    }
  }
}

function checkConsoleFilter(config, problems) {
  if (!Object.hasOwn(config, 'ConsoleFilter')) return;
  const filter = config.ConsoleFilter;
  if (!isObject(filter)) {
    problems.push(`"ConsoleFilter" must be an object with the keys ${CONSOLE_FILTER_KEYS.join(', ')}`);
    return;
  }
  if (!CONSOLE_FILTER_MODES.includes(filter.Mode)) {
    problems.push(
      `"ConsoleFilter.Mode" must be one of ${CONSOLE_FILTER_MODES.join(', ')}, found ${describe(filter.Mode)}`
    );
  }
  if (typeof filter.Pattern !== 'string' || filter.Pattern !== filter.Pattern.trim()) {
    problems.push('"ConsoleFilter.Pattern" must be text with no spaces at either end (use "" for none)');
  } else if (filter.Mode === 'regex' && filter.Pattern) {
    try {
      new RegExp(filter.Pattern);
    } catch (error) {
      problems.push(`"ConsoleFilter.Pattern" is not a valid regular expression: ${error.message}`);
    }
  }
  if (typeof filter.Strip !== 'boolean') {
    problems.push(`"ConsoleFilter.Strip" must be true or false, found ${describe(filter.Strip)}`);
  }
  for (const extra of Object.keys(filter)) {
    if (!CONSOLE_FILTER_KEYS.includes(extra)) {
      problems.push(`"ConsoleFilter.${extra}" is not a key any Server reads; Servers drop it`);
    }
  }
}

function checkOptionalKeys(config, problems) {
  if (Object.hasOwn(config, 'ConfirmationStyle')) {
    if (config.ConfirmationStyle !== 'Critical') {
      problems.push(
        `"ConfirmationStyle" may only be "Critical", found ${describe(config.ConfirmationStyle)}; leave the key out for an ordinary confirmation`
      );
    } else if (config.Confirmation !== true) {
      problems.push('"ConfirmationStyle" needs "Confirmation": true; Servers delete it otherwise');
    }
  }
  if (Object.hasOwn(config, 'Elevated') && config.Elevated !== true) {
    problems.push(
      `"Elevated" may only be true, found ${describe(config.Elevated)}; leave the key out otherwise`
    );
  }
}

// Checks one Script.json after JSON.parse. Returns what is wrong, as sentences.
export function checkScriptConfig(config) {
  if (!isObject(config)) {
    return ['must hold one JSON object; Servers skip the script or rebuild it from defaults'];
  }
  const problems = [];
  checkKeys(config, problems);
  checkPlainValues(config, problems);
  checkPlatformMap(config, 'Platforms', problems);
  if (isObject(config.Platforms)) checkPlatformFiles(config.Platforms, problems);
  checkPlatformMap(config, 'Arguments', problems);
  checkConsoleFilter(config, problems);
  checkOptionalKeys(config, problems);
  return problems;
}

// Reads a Script.json the way a Server does: the bytes as UTF-8, then
// JSON.parse. Returns { config, problems }; config is undefined when the file
// cannot be read at all.
export function parseScriptConfig(bytes) {
  if (startsWithBom(bytes)) {
    return {
      problems: ['starts with a byte-order mark, which is not valid JSON; Servers skip the whole script'],
    };
  }
  const text = decodeUtf8(bytes);
  if (text === null) return { problems: ['is not valid UTF-8 text'] };
  let config;
  try {
    config = JSON.parse(text);
  } catch (error) {
    return { problems: [`is not valid JSON, so Servers skip the whole script (${error.message})`] };
  }
  return { config, problems: checkScriptConfig(config) };
}
