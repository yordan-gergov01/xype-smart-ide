// The colour themes: upstream's 2026 themes with every branded or structural colour
// replaced by a token. Syntax colours stay upstream's (MIT), so a token is never invented.

import type { ColorToken, ColorTokens, ThemeName } from '@xype/design-tokens';

export interface ColorTheme {
  readonly $schema: string;
  readonly name: string;
  /** Relative to the theme file inside the packaged IDE: the built-in `theme-defaults`. */
  readonly include: string;
  readonly type: ThemeName;
  readonly colors: Readonly<Record<string, string>>;
}

const UPSTREAM = '../../../theme-defaults/themes/';

/** Workbench colours per token. */
const SOLID: Readonly<Partial<Record<ColorToken, readonly string[]>>> = {
  background: [
    'editor.background',
    'editorGutter.background',
    'editorStickyScroll.background',
    'breadcrumb.background',
    'tab.activeBackground',
    'tab.hoverBackground',
    'tab.unfocusedActiveBackground',
    'agents.background',
  ],
  surface: [
    'activityBar.background',
    'sideBar.background',
    'sideBarSectionHeader.background',
    'panel.background',
    'terminal.background',
    'titleBar.activeBackground',
    'titleBar.inactiveBackground',
    'statusBar.background',
    'statusBar.inactiveBackground',
    'statusBar.noFolderBackground',
    'editorGroupHeader.tabsBackground',
    'tab.inactiveBackground',
    'tab.unfocusedInactiveBackground',
    'input.background',
    'dropdown.background',
    'dropdown.listBackground',
    'quickInput.background',
    'editorWidget.background',
    'editorHoverWidget.background',
    'editorSuggestWidget.background',
    'menu.background',
    'notifications.background',
    'peekViewEditor.background',
    'peekViewResult.background',
    'commandCenter.background',
  ],
  raised: [
    'editor.lineHighlightBackground',
    'textBlockQuote.background',
    'textCodeBlock.background',
    'peekViewTitle.background',
    'notificationCenterHeader.background',
    'statusBarItem.hoverBackground',
    'list.inactiveSelectionBackground',
  ],
  border: [
    'activityBar.border',
    'sideBar.border',
    'sideBarSectionHeader.border',
    'panel.border',
    'titleBar.border',
    'statusBar.border',
    'tab.border',
    'editorGroupHeader.tabsBorder',
    'input.border',
    'dropdown.border',
    'widget.border',
    'menu.border',
    'menu.separatorBackground',
    'editorWidget.border',
    'editorHoverWidget.border',
    'editorSuggestWidget.border',
    'commandCenter.border',
    'notifications.border',
    'notificationToast.border',
  ],
  foreground: [
    'foreground',
    'editor.foreground',
    'sideBar.foreground',
    'sideBarTitle.foreground',
    'sideBarSectionHeader.foreground',
    'activityBar.foreground',
    'tab.activeForeground',
    'panelTitle.activeForeground',
    'quickInput.foreground',
    'menu.foreground',
    'list.activeSelectionForeground',
    'list.inactiveSelectionForeground',
    'editorLineNumber.activeForeground',
  ],
  muted: [
    'descriptionForeground',
    'icon.foreground',
    'activityBar.inactiveForeground',
    'tab.inactiveForeground',
    'panelTitle.inactiveForeground',
    'titleBar.activeForeground',
    'titleBar.inactiveForeground',
    'statusBar.foreground',
    'statusBar.noFolderForeground',
    'breadcrumb.foreground',
  ],
  faint: ['editorLineNumber.foreground', 'input.placeholderForeground'],
  primary: [
    'focusBorder',
    'button.background',
    'button.hoverBackground',
    'button.border',
    'badge.background',
    'progressBar.background',
    'activityBar.activeBorder',
    'activityBar.activeFocusBorder',
    'activityBarTop.activeBorder',
    'activityBarBadge.background',
    'panelTitle.activeBorder',
    'tab.activeBorderTop',
    'editorCursor.foreground',
    'extensionButton.prominentBackground',
    'extensionButton.prominentHoverBackground',
    'statusBar.debuggingBackground',
    'statusBar.focusBorder',
    'statusBarItem.focusBorder',
    'statusBarItem.prominentBackground',
    'statusBarItem.prominentHoverBackground',
    'quickInputList.focusBackground',
    'list.focusOutline',
    'menu.selectionBorder',
    'peekView.border',
    'inputValidation.infoBorder',
    'editorSuggestWidget.focusOutline',
  ],
  onPrimary: [
    'button.foreground',
    'badge.foreground',
    'activityBarBadge.foreground',
    'extensionButton.prominentForeground',
    'statusBar.debuggingForeground',
    'statusBarItem.prominentForeground',
    'statusBarItem.prominentHoverForeground',
    'quickInputList.focusForeground',
    'quickInputList.focusIconForeground',
    'quickInputList.focusHighlightForeground',
  ],
  link: [
    'textLink.foreground',
    'textLink.activeForeground',
    'editorLink.activeForeground',
    'notificationLink.foreground',
    'notificationsInfoIcon.foreground',
    'list.highlightForeground',
    'editorSuggestWidget.highlightForeground',
  ],
  warning: ['notificationsWarningIcon.foreground'],
  danger: ['errorForeground', 'notificationsErrorIcon.foreground', 'list.errorForeground'],
};

/** Highlights over text: the brand colour with an alpha channel, so the text stays readable. */
const TINTED: Readonly<Record<string, string>> = {
  'editor.selectionBackground': '59',
  'editor.inactiveSelectionBackground': '33',
  'editor.selectionHighlightBackground': '26',
  'editor.wordHighlightBackground': '33',
  'editor.wordHighlightStrongBackground': '40',
  'editor.findMatchBackground': '66',
  'editor.findMatchHighlightBackground': '33',
  'editorBracketMatch.background': '33',
  'terminal.selectionBackground': '40',
  'menu.selectionBackground': '33',
  'list.dropBackground': '1a',
  'peekViewEditor.matchHighlightBackground': '33',
  'peekViewResult.matchHighlightBackground': '33',
  'peekViewResult.selectionBackground': '26',
};

export function colorTheme(type: ThemeName, tokens: ColorTokens): ColorTheme {
  const solid = Object.entries(SOLID).flatMap(([token, keys]) =>
    keys.map((key) => [key, tokens[token as ColorToken]] as const),
  );
  const tinted = Object.entries(TINTED).map(
    ([key, alpha]) => [key, `${tokens.primary}${alpha}`] as const,
  );
  return {
    $schema: 'vscode://schemas/color-theme',
    name: type === 'dark' ? 'XYPE Dark' : 'XYPE Light',
    include: `${UPSTREAM}2026-${type}.json`,
    type,
    colors: Object.fromEntries([...solid, ...tinted]),
  };
}
