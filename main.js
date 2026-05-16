const { Modal, Plugin, PluginSettingTab, Setting } = require("obsidian");

const DEFAULT_SETTINGS = {
  defaultColumns: 2,
  minColumns: 1,
  maxColumns: 6,
  propertyNames: "steam_media_grid_columns, media_grid_columns",
  calloutName: "steam-media-grid",
  gridClassName: "steam-media-grid",
  enableLightbox: true,
  suppressNativeHoverPreview: true,
  hideCalloutTitle: true,
  gap: "12px",
};

module.exports = class VaultMediaGridPlugin extends Plugin {
  async onload() {
    this.settings = await this.loadSettings();
    this.pointerStart = null;
    this.addSettingTab(new VaultMediaGridSettingTab(this.app, this));

    this.registerMarkdownPostProcessor((element, context) => {
      this.applyMediaGridColumns(element, context && context.sourcePath);
    });

    this.registerEvent(this.app.metadataCache.on("changed", (file) => {
      this.applyMediaGridColumnsForFile(file);
    }));

    this.registerEvent(this.app.workspace.on("active-leaf-change", () => {
      this.applyMediaGridColumnsForActiveFile();
    }));

    this.registerEvent(this.app.workspace.on("layout-change", () => {
      this.applyMediaGridColumnsForActiveFile();
    }));

    this.registerDomEvent(document, "click", (event) => {
      this.handleMediaGridMediaClick(event).catch((error) => {
        console.error("Vault Media Grid media click failed", error);
      });
    }, true);

    this.registerDomEvent(document, "pointerdown", (event) => {
      this.rememberPointerStart(event);
      this.suppressMediaGridNativePreview(event);
    }, true);

    this.registerDomEvent(document, "pointermove", (event) => {
      this.suppressMediaGridNativePreview(event);
    }, true);

    this.registerDomEvent(document, "mouseover", (event) => {
      this.suppressMediaGridNativePreview(event);
    }, true);

    this.observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node instanceof HTMLElement) {
            this.applyMediaGridColumnsForActiveFile(node);
          }
        }
      }
    });
    this.observer.observe(document.body, { childList: true, subtree: true });
    this.register(() => this.observer.disconnect());
  }

  applyMediaGridColumnsForActiveFile(root) {
    const file = this.app.workspace.getActiveFile();
    if (file) {
      this.applyMediaGridColumns(root || document.body, file.path);
    }
  }

  applyMediaGridColumnsForFile(file) {
    if (!file) return;
    this.applyMediaGridColumns(document.body, file.path);
  }

  applyMediaGridColumns(root, sourcePath) {
    if (!(root instanceof HTMLElement)) return;

    const columns = this.readMediaGridColumns(sourcePath);
    if (!columns) return;

    const grids = this.findMediaGridElements(root, `.${cssEscape(this.settings.gridClassName)}`);
    const callouts = this.findMediaGridElements(root, `.callout[data-callout="${cssEscape(this.settings.calloutName)}"]`);

    grids.forEach((grid) => {
      if (sourcePath) grid.dataset.sourcePath = sourcePath;
      this.applyGridStyles(grid, columns);
    });

    callouts.forEach((callout) => {
      if (sourcePath) callout.dataset.sourcePath = sourcePath;
      this.applyCalloutGridStyles(callout, columns);
    });
  }

  findMediaGridElements(root, selector) {
    const matches = [];
    if (root.matches && root.matches(selector)) {
      matches.push(root);
    }
    matches.push(...Array.from(root.querySelectorAll(selector)));
    return matches;
  }

  applyGridStyles(grid, columns) {
    grid.dataset.columns = String(columns);
    grid.style.setProperty("--steam-media-grid-columns", String(columns));
    grid.style.display = "grid";
    grid.style.gridTemplateColumns = "repeat(var(--steam-media-grid-columns), minmax(0, 1fr))";
    grid.style.gap = this.settings.gap;
    grid.style.width = "100%";
  }

  applyCalloutGridStyles(callout, columns) {
    callout.dataset.columns = String(columns);
    callout.style.setProperty("--steam-media-grid-columns", String(columns));

    const title = callout.querySelector(".callout-title");
    if (title && this.settings.hideCalloutTitle) {
      title.style.display = "none";
    }

    const content = callout.querySelector(".callout-content") || callout;
    content.style.display = "grid";
    content.style.gridTemplateColumns = "repeat(var(--steam-media-grid-columns), minmax(0, 1fr))";
    content.style.gap = this.settings.gap;
    content.style.width = "100%";

    Array.from(content.children).forEach((child) => {
      child.style.margin = "0";
      child.style.minWidth = "0";
    });

    content.querySelectorAll(":scope > p").forEach((paragraph) => {
      paragraph.style.display = "contents";
    });

    content.querySelectorAll(".internal-embed, .media-embed, img, video").forEach((element) => {
      element.style.display = "block";
      element.style.minWidth = "0";
      element.style.width = "100%";
      element.style.maxWidth = "100%";
    });

    content.querySelectorAll("img, video").forEach((media) => {
      media.style.height = "auto";
      media.style.borderRadius = "6px";
    });
  }

  readMediaGridColumns(sourcePath) {
    const file = sourcePath
      ? this.app.vault.getAbstractFileByPath(sourcePath)
      : this.app.workspace.getActiveFile();
    if (!file) return 0;

    const cache = this.app.metadataCache.getFileCache(file);
    const frontmatter = cache && cache.frontmatter ? cache.frontmatter : {};
    const value = this.mediaGridPropertyNames()
      .map((name) => frontmatter[name])
      .find((candidate) => candidate !== undefined && candidate !== null && String(candidate).trim() !== "") ||
      this.settings.defaultColumns;
    const columns = Number.parseInt(String(value || ""), 10);
    if (!Number.isFinite(columns)) return 0;
    return Math.min(this.settings.maxColumns, Math.max(this.settings.minColumns, columns));
  }

  mediaGridPropertyNames() {
    return String(this.settings.propertyNames || "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
  }

  async handleMediaGridMediaClick(event) {
    if (event.defaultPrevented || event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (this.isDragGesture(event)) return;

    const media = target.matches("img, video") ? target : target.closest("img, video");
    const embed = target.closest(".internal-embed, .media-embed");
    const clickedMedia = media || (embed && embed.querySelector("img, video"));
    if (!clickedMedia) return;

    if (!this.settings.enableLightbox) return;

    const grid = clickedMedia.closest(`.callout[data-callout="${cssEscape(this.settings.calloutName)}"], .${cssEscape(this.settings.gridClassName)}`);
    if (!grid) return;

    const linkPath = this.readMediaPathFromElement(clickedMedia, embed);
    if (!linkPath) return;

    const activeFile = this.app.workspace.getActiveFile();
    const sourcePath = grid.dataset.sourcePath || (activeFile && activeFile.path) || "";
    const file = this.resolveMediaFile(linkPath, sourcePath);
    if (!file) return;

    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") {
      event.stopImmediatePropagation();
    }

    new VaultMediaLightboxModal(this.app, file).open();
  }

  rememberPointerStart(event) {
    if (!(event.target instanceof HTMLElement) || event.button !== 0) return;
    if (!this.findMediaGridFromTarget(event.target)) {
      this.pointerStart = null;
      return;
    }

    this.pointerStart = {
      x: event.clientX,
      y: event.clientY,
      time: Date.now(),
    };
  }

  isDragGesture(event) {
    if (!this.pointerStart) return false;
    const dx = Math.abs(event.clientX - this.pointerStart.x);
    const dy = Math.abs(event.clientY - this.pointerStart.y);
    return dx > 6 || dy > 6;
  }

  suppressMediaGridNativePreview(event) {
    if (!this.settings.suppressNativeHoverPreview) return;
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (!this.findMediaGridFromTarget(target)) return;
    if (!target.closest("img, video, .internal-embed, .media-embed")) return;

    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === "function") {
      event.stopImmediatePropagation();
    }
  }

  findMediaGridFromTarget(target) {
    return target.closest(`.callout[data-callout="${cssEscape(this.settings.calloutName)}"], .${cssEscape(this.settings.gridClassName)}`);
  }

  readMediaPathFromElement(media, embed) {
    const wrapper = embed || media.closest(".internal-embed, .media-embed");
    const candidates = [
      wrapper && wrapper.getAttribute("src"),
      wrapper && wrapper.getAttribute("alt"),
      wrapper && wrapper.dataset && wrapper.dataset.src,
      wrapper && wrapper.dataset && wrapper.dataset.path,
      media.getAttribute("alt"),
      media.getAttribute("src"),
    ];

    for (const candidate of candidates) {
      const linkPath = this.cleanMediaPath(candidate);
      if (linkPath) return linkPath;
    }

    return "";
  }

  cleanMediaPath(value) {
    const text = String(value || "").trim();
    if (!text || /^https?:\/\//i.test(text) || /^app:\/\//i.test(text)) return "";

    const wikiMatch = text.match(/!?\[\[([^\]]+)\]\]/);
    const path = wikiMatch ? wikiMatch[1] : text;
    return path.split("|")[0].split("#")[0].trim();
  }

  resolveMediaFile(linkPath, sourcePath) {
    return this.app.metadataCache.getFirstLinkpathDest(linkPath, sourcePath) ||
      this.app.vault.getAbstractFileByPath(linkPath);
  }

  async loadSettings() {
    return { ...DEFAULT_SETTINGS, ...((await this.loadData()) || {}) };
  }

  async saveSettings() {
    this.settings.defaultColumns = clampNumber(this.settings.defaultColumns, 1, 12, DEFAULT_SETTINGS.defaultColumns);
    this.settings.minColumns = clampNumber(this.settings.minColumns, 1, 12, DEFAULT_SETTINGS.minColumns);
    this.settings.maxColumns = clampNumber(this.settings.maxColumns, this.settings.minColumns, 12, DEFAULT_SETTINGS.maxColumns);
    this.settings.propertyNames = String(this.settings.propertyNames || DEFAULT_SETTINGS.propertyNames).trim();
    this.settings.calloutName = safeCssToken(this.settings.calloutName, DEFAULT_SETTINGS.calloutName);
    this.settings.gridClassName = safeCssToken(this.settings.gridClassName, DEFAULT_SETTINGS.gridClassName);
    this.settings.enableLightbox = Boolean(this.settings.enableLightbox);
    this.settings.suppressNativeHoverPreview = Boolean(this.settings.suppressNativeHoverPreview);
    this.settings.hideCalloutTitle = Boolean(this.settings.hideCalloutTitle);
    this.settings.gap = String(this.settings.gap || DEFAULT_SETTINGS.gap).trim();
    await this.saveData(this.settings);
    this.applyMediaGridColumnsForActiveFile();
  }
};

class VaultMediaGridSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Vault Media Grid" });

    this.addNumber("Default columns", "Used when none of the configured frontmatter fields are present.", "defaultColumns");
    this.addNumber("Minimum columns", "Lower bound for rendered grids.", "minColumns");
    this.addNumber("Maximum columns", "Upper bound for rendered grids.", "maxColumns");

    new Setting(containerEl)
      .setName("Column property names")
      .setDesc("Comma-separated frontmatter fields checked in order.")
      .addText((text) => text
        .setPlaceholder(DEFAULT_SETTINGS.propertyNames)
        .setValue(this.plugin.settings.propertyNames)
        .onChange(async (value) => {
          this.plugin.settings.propertyNames = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName("Callout name")
      .setDesc("Callout type to treat as a media grid.")
      .addText((text) => text
        .setPlaceholder(DEFAULT_SETTINGS.calloutName)
        .setValue(this.plugin.settings.calloutName)
        .onChange(async (value) => {
          this.plugin.settings.calloutName = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName("Grid CSS class")
      .setDesc("HTML class to treat as a media grid.")
      .addText((text) => text
        .setPlaceholder(DEFAULT_SETTINGS.gridClassName)
        .setValue(this.plugin.settings.gridClassName)
        .onChange(async (value) => {
          this.plugin.settings.gridClassName = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName("Grid gap")
      .setDesc("CSS gap used between media items.")
      .addText((text) => text
        .setPlaceholder(DEFAULT_SETTINGS.gap)
        .setValue(this.plugin.settings.gap)
        .onChange(async (value) => {
          this.plugin.settings.gap = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName("Enable lightbox")
      .setDesc("Open clicked grid media in the floating fullscreen preview.")
      .addToggle((toggle) => toggle
        .setValue(Boolean(this.plugin.settings.enableLightbox))
        .onChange(async (value) => {
          this.plugin.settings.enableLightbox = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName("Suppress native hover preview")
      .setDesc("Prevents Obsidian's embed peek/popover from triggering while interacting with media-grid images.")
      .addToggle((toggle) => toggle
        .setValue(Boolean(this.plugin.settings.suppressNativeHoverPreview))
        .onChange(async (value) => {
          this.plugin.settings.suppressNativeHoverPreview = value;
          await this.plugin.saveSettings();
        }));

    new Setting(containerEl)
      .setName("Hide callout title")
      .setDesc("Hide the callout title row for media-grid callouts.")
      .addToggle((toggle) => toggle
        .setValue(Boolean(this.plugin.settings.hideCalloutTitle))
        .onChange(async (value) => {
          this.plugin.settings.hideCalloutTitle = value;
          await this.plugin.saveSettings();
        }));
  }

  addNumber(name, desc, key) {
    new Setting(this.containerEl)
      .setName(name)
      .setDesc(desc)
      .addText((text) => text
        .setValue(String(this.plugin.settings[key]))
        .onChange(async (value) => {
          this.plugin.settings[key] = Number.parseInt(value, 10);
          await this.plugin.saveSettings();
        }));
  }
}

function clampNumber(value, min, max, fallback) {
  const number = Number.parseInt(String(value), 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function safeCssToken(value, fallback) {
  const text = String(value || "").trim();
  return /^[A-Za-z0-9_-]+$/.test(text) ? text : fallback;
}

function cssEscape(value) {
  if (globalThis.CSS && typeof globalThis.CSS.escape === "function") {
    return globalThis.CSS.escape(String(value || ""));
  }
  return String(value || "").replace(/[^A-Za-z0-9_-]/g, "\\$&");
}

class VaultMediaLightboxModal extends Modal {
  constructor(app, file) {
    super(app);
    this.file = file;
  }

  onOpen() {
    this.containerEl.classList.add("vault-media-lightbox-container");
    this.modalEl.classList.add("vault-media-lightbox-modal");
    this.contentEl.empty();

    const shell = this.contentEl.createDiv({ cls: "vault-media-lightbox-shell" });
    const closeButton = shell.createEl("button", {
      cls: "vault-media-lightbox-close",
      attr: { "aria-label": "Close media preview" },
    });
    closeButton.textContent = "x";

    const resourcePath = this.app.vault.getResourcePath(this.file);
    const extension = String(this.file.extension || "").toLowerCase();
    const isVideo = ["mp4", "webm", "mov", "m4v", "ogv"].includes(extension);
    const media = shell.createEl(isVideo ? "video" : "img", {
      cls: "vault-media-lightbox-media",
      attr: {
        src: resourcePath,
        title: this.file.basename,
      },
    });

    if (isVideo) {
      media.controls = true;
      media.autoplay = true;
      media.loop = true;
      media.muted = true;
      media.playsInline = true;
    } else {
      media.alt = this.file.basename;
      media.draggable = false;
    }

    closeButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    });

    shell.addEventListener("click", (event) => {
      if (event.target === shell) {
        this.close();
      }
    });

    media.addEventListener("click", (event) => {
      event.stopPropagation();
    });
  }
}
