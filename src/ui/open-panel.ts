const PLUGIN_ID = "com.editorial.autoclose";
const PLUGIN_MENU = "EDITORIAL AUTOCLOSE";

type PluginRecord = {
  id?: string;
  showPanel?: (panelId: string) => void;
};

type MenuNode = {
  isValid?: boolean;
  name?: string;
  title?: string;
  label?: string;
  id?: string | number;
  submenus?: MenuBag;
  menuItems?: MenuBag;
  associatedMenuAction?: MenuNode;
  eventListeners?: ListenerList;
  checked?: boolean;
  remove?: () => void;
};

type MenuBag = {
  length?: number | (() => number);
  itemByName?: (name: string) => MenuNode;
  item?: (index: string | number) => MenuNode;
  add?: (value: unknown) => MenuNode;
  [index: number]: MenuNode | undefined;
};

type ListenerList = {
  length?: number;
  item?: (index: number) => { remove?: () => void };
  everyItem?: () => { remove?: () => void };
  [index: number]: { remove?: () => void } | undefined;
};

type InDesignMenus = {
  menus: MenuBag;
  menuActions?: MenuBag;
  scriptMenuActions: MenuBag;
};

export function openPluginPanel(panelId: string): void {
  try {
    const uxp = require("uxp") as {
      entrypoints?: { _pluginInfo?: { id?: string } };
      pluginManager?: { plugins?: Iterable<PluginRecord> };
    };
    const plugins = uxp.pluginManager?.plugins;
    if (!plugins) return;
    const pluginId = uxp.entrypoints?._pluginInfo?.id || PLUGIN_ID;
    const mine = Array.from(plugins).find((plugin) => plugin.id === pluginId);
    mine?.showPanel?.(panelId);
  } catch {
    // sem permissão ipc o painel não abre por aqui
  }
}

function real(node: MenuNode | null | undefined): node is MenuNode {
  return Boolean(node && node.isValid !== false);
}

function readField(node: MenuNode | null | undefined, field: "name" | "title" | "label" | "id"): string {
  if (!node) return "";
  try {
    const value = node[field];
    return value == null ? "" : String(value);
  } catch {
    return "";
  }
}

function menuText(node: MenuNode | null | undefined): string {
  if (!node) return "";
  const own = [readField(node, "name"), readField(node, "title"), readField(node, "label"), readField(node, "id")];
  let actionText = "";
  try {
    const action = node.associatedMenuAction;
    if (action) {
      actionText = [readField(action, "name"), readField(action, "title"), readField(action, "label"), readField(action, "id")].join("\n");
    }
  } catch {
    actionText = "";
  }
  return `${own.join("\n")}\n${actionText}`;
}

function lengthOf(bag: MenuBag | undefined): number {
  if (!bag) return 0;
  try {
    const value = typeof bag.length === "function" ? bag.length() : bag.length;
    return typeof value === "number" ? value : 0;
  } catch {
    return 0;
  }
}

function at(bag: MenuBag | undefined, index: number): MenuNode | null {
  if (!bag) return null;
  try {
    const byItem = bag.item?.(index);
    if (byItem) return byItem;
  } catch {
    // índice inválido
  }
  return bag[index] || null;
}

function findNamed(bag: MenuBag | undefined, names: string[]): MenuNode | null {
  if (!bag) return null;
  for (const name of names) {
    try {
      const byName = bag.itemByName?.(name);
      if (real(byName)) return byName;
    } catch {
      // nome inexistente
    }
    try {
      const byItem = bag.item?.(name);
      if (real(byItem)) return byItem;
    } catch {
      // nome inexistente
    }
  }
  return null;
}

function appMenus(): InDesignMenus | null {
  try {
    const { getInDesignApp } = require("../utils/indesign-runtime") as {
      getInDesignApp: () => InDesignMenus;
    };
    return getInDesignApp();
  } catch {
    return null;
  }
}

function pluginsMenu(app: InDesignMenus): MenuNode | null {
  const main = findNamed(app.menus, ["$ID/Main", "Main"]);
  return findNamed(main?.submenus, ["$ID/Plug-Ins", "Plug-Ins", "Plug-ins", "Plugins"]);
}

function isPluginSubmenu(node: MenuNode): boolean {
  return menuText(node).toLowerCase().includes(PLUGIN_MENU.toLowerCase());
}

function menuEntries(submenu: MenuNode): MenuNode[] {
  const items = submenu.menuItems;
  const found: MenuNode[] = [];
  const count = lengthOf(items);
  for (let index = 0; index < count; index += 1) {
    const item = at(items, index);
    if (item && real(item)) found.push(item);
  }
  return found;
}

function removeNode(node: MenuNode | null | undefined): void {
  try {
    node?.remove?.();
  } catch {
    // item já saiu do menu
  }
}

function listenerCount(listeners: ListenerList | undefined): number {
  return typeof listeners?.length === "number" ? listeners.length : 0;
}

function removeDeadActions(actions: MenuBag): void {
  ["CAPAS AUTOCLOSE", "EDITORIAL AUTOCLOSE"].forEach((name) => {
    const action = findNamed(actions, [name]);
    const listeners = action?.eventListeners;
    const count = listenerCount(listeners);
    if (!action || count <= 0) return;
    try {
      listeners?.everyItem?.().remove?.();
    } catch {
      // remove um a um abaixo
    }
    for (let index = count - 1; index >= 0; index -= 1) {
      try {
        (listeners?.item?.(index) || listeners?.[index])?.remove?.();
      } catch {
        // listener já removido
      }
    }
    removeNode(action);
  });
}

function pluginSubmenus(plugins: MenuNode | null): MenuNode[] {
  const submenus = plugins?.submenus;
  const found: MenuNode[] = [];
  const count = lengthOf(submenus);
  for (let index = 0; index < count; index += 1) {
    const submenu = at(submenus, index);
    if (submenu && real(submenu) && isPluginSubmenu(submenu)) found.push(submenu);
  }
  return found;
}

function hasOpenPanelItem(submenu: MenuNode): boolean {
  return menuEntries(submenu).some((item) => {
    try {
      return item.checked === true;
    } catch {
      return false;
    }
  });
}

/** O InDesign guarda o submenu antigo e o UXP cria outro. Fica só um. */
function keepSinglePluginSubmenu(plugins: MenuNode | null): void {
  const submenus = plugins?.submenus;
  const indexes: number[] = [];
  const count = lengthOf(submenus);
  for (let index = 0; index < count; index += 1) {
    const submenu = at(submenus, index);
    if (submenu && real(submenu) && isPluginSubmenu(submenu)) indexes.push(index);
  }
  if (indexes.length < 2) return;

  let keep = indexes[0];
  for (const index of indexes) {
    const submenu = at(submenus, index);
    if (submenu && hasOpenPanelItem(submenu)) {
      keep = index;
      break;
    }
  }

  for (let cursor = indexes.length - 1; cursor >= 0; cursor -= 1) {
    if (indexes[cursor] === keep) continue;
    removeNode(at(submenus, indexes[cursor]));
  }
}

function dropEmptySubmenus(matches: MenuNode[]): MenuNode[] {
  const filled: MenuNode[] = [];
  matches.forEach((submenu) => {
    if (lengthOf(submenu.menuItems) === 0) removeNode(submenu);
    else filled.push(submenu);
  });
  return filled;
}

/**
 * Apaga só o submenu antigo criado por script.
 * O menu do plugin continua com EDITORIAL AUTOCLOSE e CAPAS AUTOCLOSE.
 */
export function removeStalePluginMenus(removeAll: boolean): void {
  const app = appMenus();
  if (!app) return;
  if (removeAll) {
    pluginSubmenus(pluginsMenu(app)).forEach(removeNode);
    removeDeadActions(app.scriptMenuActions);
    return;
  }

  removeDeadActions(app.scriptMenuActions);
  keepSinglePluginSubmenu(pluginsMenu(app));
  dropEmptySubmenus(pluginSubmenus(pluginsMenu(app)));
}
