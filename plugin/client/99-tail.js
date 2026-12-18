    /* ------------------------------------------------------------------ *
     * plugin entry
     * ------------------------------------------------------------------ */

    /*
     * 0267: секция «Workflow» в панели сессии DSH 0.3.0. Компактный блок про
     * пространство текущей сессии: корень/воркспейс, движок, сторож и задачи.
     * Вне настроенных корней панели секция ничего не рисует и не шлёт чужих
     * запросов — сначала читается только список корней.
     */
    function sectionInside(parent, child) {
      const normalize = (value) => String(value || "").replace(/\\/g, "/").replace(/\/+$/u, "").toLowerCase();
      const parentPath = normalize(parent);
      const childPath = normalize(child);
      if (!parentPath || !childPath) return false;
      return childPath === parentPath || childPath.indexOf(parentPath + "/") === 0;
    }

    const SECTION_ICONS = {
      root: "M2 4.5 8 1.5l6 3v7l-6 3-6-3z",
      guard: "M8 1.5 13 3v4c0 3.2-2.1 5.6-5 7-2.9-1.4-5-3.8-5-7V3z",
      tasks: "M2.5 3.5h11v9h-11zM5 6.5h6M5 9.5h4",
      "tasks-active": "M2.5 3.5h11v9h-11zM5 6.5h6M5 9.5h4",
      "tasks-attention": "M8 1.5 13 3v4c0 3.2-2.1 5.6-5 7-2.9-1.4-5-3.8-5-7V3z",
      error: "M8 2v7M8 12v1.5",
    };

    function sectionRow(kind, content, trailing, title) {
      return h(
        "div",
        {
          "data-session-panel-row": "",
          "data-workflow-row": kind,
          title: title || undefined,
          style: { display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", minWidth: 0 },
        },
        h(
          "span",
          {
            "data-row-part": "body",
            style: { display: "flex", alignItems: "center", gap: "6px", minWidth: 0, flex: "1 1 auto" },
          },
          h(
            "span",
            {
              "data-row-part": "icon",
              "aria-hidden": "true",
              style: { display: "inline-flex", alignItems: "center", color: T.secondary, flex: "0 0 auto" },
            },
            h(
              "svg",
              {
                width: 16,
                height: 16,
                viewBox: "0 0 16 16",
                fill: "none",
                stroke: "currentColor",
                strokeWidth: 1.5,
                "aria-hidden": "true",
              },
              h("path", {
                d: SECTION_ICONS[kind] || SECTION_ICONS.root,
                strokeLinecap: "round",
                strokeLinejoin: "round",
              }),
            ),
          ),
          h(
            "span",
            {
              "data-row-part": "content",
              style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
            },
            content,
          ),
        ),
        h(
          "span",
          {
            "data-row-part": "trailing",
            style: { color: T.tertiary, flex: "0 0 auto", fontSize: "11px" },
          },
          trailing === null || trailing === undefined ? "" : String(trailing),
        ),
      );
    }

    function WorkflowPanelSection(props) {
      const source = props || {};
      const directory = (typeof source.useProjection === "function" && source.useProjection("workingDirectory"))
        || (typeof source.useSessions === "function" && source.useSessions(
          (snapshot) => snapshot && snapshot.byId && snapshot.byId[source.sessionId]
            ? snapshot.byId[source.sessionId].cwd
            : undefined,
        ))
        || null;
      const colorScheme = typeof source.useTheme === "function"
        ? source.useTheme((snapshot) => (snapshot && snapshot.active ? snapshot.active.colorScheme : undefined))
        : undefined;
      const [state, setState] = React.useState({ loading: false, error: null, status: null, tasks: null });
      /* 0270: предпочтение «показывать секцию» читается безопасно. */
      const panelSection = readWorkflowPrefs().panelSection;

      React.useEffect(() => {
        let cancelled = false;
        if (!panelSection || !directory) {
          setState({ loading: false, error: null, status: null, tasks: null });
          return undefined;
        }
        setState({ loading: true, error: null, status: null, tasks: null });
        (async () => {
          try {
            const list = await apiGet("/api/status");
            const roots = list && Array.isArray(list.roots) ? list.roots : [];
            let match = null;
            for (const item of roots) {
              if (!item || typeof item.path !== "string") continue;
              if (!sectionInside(item.path, directory)) continue;
              if (!match || item.path.length > match.length) match = item.path;
            }
            if (cancelled) return;
            if (!match) {
              setState({ loading: false, error: null, status: null, tasks: null });
              return;
            }
            const both = await Promise.all([
              apiGet("/api/status", match),
              apiGet("/api/tasks", match),
            ]);
            if (cancelled) return;
            setState({ loading: false, error: null, status: both[0] || null, tasks: both[1] || null });
          } catch (failure) {
            if (cancelled) return;
            setState({ loading: false, error: errorText(failure), status: null, tasks: null });
          }
        })();
        return () => {
          cancelled = true;
        };
      }, [directory, panelSection]);

      if (!panelSection) return null;
      if (!directory) return null;
      if (state.error) {
        return h(
          "div",
          {
            "data-workflow-section": "",
            "data-workflow-state": "error",
            "data-color-scheme": colorScheme || undefined,
            style: { display: "flex", flexDirection: "column", gap: "2px" },
          },
          sectionRow("error", "workflow: " + String(state.error), null),
        );
      }
      if (!state.status) return null;

      const status = state.status;
      const engine = status.engine || {};
      const guard = status.guard || {};
      const rootLine = rootLabel(status.root || directory) + " · движок "
        + (engine.installed ? "v" + fmt(engine.version) : "не подключён");
      const guardSubscriptions = guard.registration
        && guard.registration.preExecute === true
        && guard.registration.postExecute === true
        ? " · pre+post"
        : " · без подписок";
      const guardLine = "сторож: " + fmt(guard.policy)
        + (guard.guardStatus && guard.guardStatus.registered === true
          ? guardSubscriptions
          : " · не зарегистрирован");
      const taskData = state.tasks || {};
      let taskLine = "задачи: нет данных";
      let taskTrailing = null;
      if (taskData.counts) {
        const counts = taskData.counts;
        const active = ["incomplete", "contract", "attack", "lock", "red", "green"]
          .reduce((sum, key) => sum + (Number(counts[key]) || 0), 0);
        const accepted = Number(counts.accepted) || 0;
        const remarks = Number(counts.remarks) || 0;
        taskLine = "задачи: в работе " + active + " · принято " + accepted
          + (remarks > 0 ? " · замечаний " + remarks : "");
        taskTrailing = Array.isArray(taskData.tasks) ? "всего " + taskData.tasks.length : null;
      }
      /*
       * 0270: строки активных задач и замечаний по tasks[] из уже
       * запрошенного /api/tasks: до трёх в строке, сортировка по id.
       */
      const taskList = Array.isArray(taskData.tasks) ? taskData.tasks.filter((task) => task && typeof task === "object") : [];
      const byId = (left, right) => {
        const a = String(left.id === undefined || left.id === null ? "" : left.id);
        const b = String(right.id === undefined || right.id === null ? "" : right.id);
        return a < b ? -1 : a > b ? 1 : 0;
      };
      const summarizeTasks = (items) => items
        .slice(0, 3)
        .map((task) => String(task.id) + " — " + stageLabel(task.stage))
        .join(", ")
        + (items.length > 3 ? " и ещё " + (items.length - 3) : "");
      const activeTasks = taskList
        .filter((task) => WORKING_STAGES.includes(task.stage))
        .sort(byId);
      const attentionTasks = taskList
        .filter((task) => task.stage === "remarks")
        .sort(byId);
      const activeLine = activeTasks.length > 0 ? "в работе: " + summarizeTasks(activeTasks) : null;
      const attentionLine = attentionTasks.length > 0 ? "замечания: " + summarizeTasks(attentionTasks) : null;
      return h(
        "div",
        {
          "data-workflow-section": "",
          "data-workflow-state": "ready",
          "data-color-scheme": colorScheme || undefined,
          style: { display: "flex", flexDirection: "column", gap: "2px" },
        },
        sectionRow("root", rootLine, null, status.root || directory),
        sectionRow("guard", guardLine, guard.policy || null),
        sectionRow("tasks", taskLine, taskTrailing),
        activeLine ? sectionRow("tasks-active", activeLine, null) : null,
        attentionLine ? sectionRow("tasks-attention", attentionLine, null) : null,
      );
    }

    /*
     * 0270 (0.9.44): группа «Workflow» в «Общих настройках» DSH. Контролы
     * пишут предпочтения в localStorage и сразу обновляют локальное состояние;
     * сеть не нужна.
     */
    const PREF_TABS = [
      ["board", "Доска"],
      ["overview", "Обзор"],
    ];

    function WorkflowSettingsGroup() {
      const [prefs, setPrefs] = React.useState(() => readWorkflowPrefs());
      const update = (patch) => setPrefs(writeWorkflowPrefs(patch));
      return h(
        "div",
        {
          "data-wf-settings": "",
          style: {
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            fontSize: "12px",
            color: T.text,
          },
        },
        h("h3", { style: { margin: 0, fontSize: "14px", fontWeight: 600 } }, "Workflow"),
        h(
          "label",
          { style: { display: "flex", flexDirection: "column", gap: "4px", color: T.secondary } },
          "Стартовая вкладка консоли",
          h(
            "select",
            {
              "data-wf-setting": "startTab",
              value: prefs.startTab,
              style: Object.assign({}, S.input, { minWidth: "160px", maxWidth: "260px" }),
              onChange: (event) => update({ startTab: event.target.value }),
            },
            PREF_TABS.map(([value, label]) => h("option", { key: value, value: value, style: S.option }, label)),
          ),
        ),
        h(
          "label",
          { style: { display: "inline-flex", gap: "6px", alignItems: "center", cursor: "pointer" } },
          h("input", {
            type: "checkbox",
            "data-wf-setting": "showEmpty",
            checked: prefs.showEmpty,
            onChange: (event) => update({ showEmpty: event.target.checked }),
          }),
          "Показывать пустые стадии на доске",
        ),
        h(
          "label",
          { style: { display: "inline-flex", gap: "6px", alignItems: "center", cursor: "pointer" } },
          h("input", {
            type: "checkbox",
            "data-wf-setting": "panelSection",
            checked: prefs.panelSection,
            onChange: (event) => update({ panelSection: event.target.checked }),
          }),
          "Показывать секцию «Workflow» в панели сессии",
        ),
        h(
          "div",
          { style: Object.assign({}, S.hint, { margin: 0 }) },
          "Корни и сторож задаются в cordis.patch.yml профиля, состояние — в «Консоли workflow».",
        ),
      );
    }

    function apply(rawContext) {
      const ctx = rawContext;
      let workspaceService = null;
      try {
        workspaceService = ctx.get ? ctx.get("uiWorkspace") : null;
      } catch {
        workspaceService = null;
      }
      if (!workspaceService && typeof ctx.inject === "function") {
        try {
          ctx.inject(["uiWorkspace"], (scope) => {
            workspaceService = scope.uiWorkspace || null;
          });
        } catch {
          /* optional service */
        }
      }
      const readWorkspace = () => {
        if (workspaceService) return workspaceService;
        try {
          return ctx.get ? ctx.get("uiWorkspace") : null;
        } catch {
          return null;
        }
      };
      const View = createView(readWorkspace);
      ctx.slots.inject("conversation.view", () =>
        ctx.slots.register(
          { name: "conversation.view", id: VIEW_ID, order: ORDER, label: () => VIEW_LABEL },
          View,
        ),
      );
      ctx.slots.inject("conversation.session.panel.section", () =>
        ctx.slots.register(
          {
            name: "conversation.session.panel.section",
            id: PANEL_SECTION_ID,
            order: PANEL_SECTION_ORDER,
            label: () => PANEL_SECTION_LABEL,
          },
          WorkflowPanelSection,
        ),
      );
      ctx.slots.inject("settings.general.group", () =>
        ctx.slots.register(
          {
            name: "settings.general.group",
            id: "workflow",
            order: 70,
            label: () => "Workflow",
          },
          WorkflowSettingsGroup,
        ),
      );
    }

    exports.apply = apply;
    exports.inject = ["slots", "uiResponsive", "theme"];
    return module.exports;
  },
});
