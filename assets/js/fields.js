/**
 * Field rendering and validation for the questionnaire.
 *
 * Each field is described by JSON (see data/questionnaire.json) and rendered as
 * plain DOM built with createElement + textContent: user data never goes through
 * innerHTML, so the strict CSP stays satisfied and XSS is not possible.
 *
 * A field value lives in an answer object: { value?: unknown, unknown?: boolean }.
 * "I don't know" is a first-class answer: the control is disabled and the field
 * counts as answered for validation.
 */

import { t, tRaw, formatCurrency, formatDate } from "./i18n.js";

/**
 * Tiny DOM helper.
 * @param {string} tag
 * @param {Record<string, unknown>} [props]
 * @param {Array<Node | string | null | undefined>} [children]
 */
export function createElement(tag, props = {}, children = []) {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (key === "class") {
      node.className = String(value);
    } else if (key === "text") {
      node.textContent = String(value);
    } else if (key === "dataset") {
      Object.assign(node.dataset, value);
    } else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "value") {
      node.value = String(value);
    } else {
      node.setAttribute(key, value === true ? "" : String(value));
    }
  }

  for (const child of children) {
    if (child !== null && child !== undefined) {
      node.append(child);
    }
  }

  return node;
}

/** Stable DOM id from an answer path. */
export function idFromPath(path) {
  return `f-${path.replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

/** Option list of a field: [{ value, label }]. */
function optionEntries(optionsKey) {
  const raw = tRaw(optionsKey);
  return raw && typeof raw === "object" ? Object.entries(raw) : [];
}

function hasValue(answer) {
  if (!answer || answer.unknown) {
    return false;
  }
  const { value } = answer;
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  return value !== undefined && value !== null && String(value).trim() !== "";
}

/** Basic, deliberately permissive e-mail check (the browser also validates). */
export function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(value).trim());
}

/** Phone check: allows spaces, dots, dashes, parentheses and a leading +. */
export function isValidPhone(value) {
  const cleaned = String(value).trim();
  if (!/^[+()\d\s.-]+$/.test(cleaned)) {
    return false;
  }
  const digits = cleaned.replace(/\D/g, "");
  return digits.length >= 6 && digits.length <= 15;
}

/**
 * Validates one field.
 * @returns {string | null} An i18n key describing the problem, or null.
 */
export function validateField(field, answer) {
  if (field.type === "repeat") {
    const items = Array.isArray(answer?.value) ? answer.value : [];
    const minimum = field.min ?? 0;
    if (items.length < minimum) {
      return "validation.required";
    }
    for (const item of items) {
      for (const subField of field.fields ?? []) {
        const error = validateField(subField, item?.[subField.id] ?? {});
        if (error) {
          return error;
        }
      }
    }
    return null;
  }

  // A stored answer may still carry `unknown: true` from a version of the form
  // that offered the option on this field. When the field no longer offers it,
  // the stale flag is ignored and the field is treated as empty.
  const effective =
    field.unknownAllowed === false && answer?.unknown
      ? { ...answer, unknown: false, value: "" }
      : answer;

  if (effective?.unknown) {
    return null;
  }

  if (field.type === "slider" && effective?.noMaximum) {
    return null;
  }

  if (!hasValue(effective)) {
    return field.required ? "validation.required" : null;
  }

  if (field.type === "email" && !isValidEmail(effective.value)) {
    return "validation.email";
  }

  if (field.type === "tel" && !isValidPhone(effective.value)) {
    return "validation.phone";
  }

  if (field.type === "url" && !/^https?:\/\//i.test(String(effective.value).trim())) {
    return "validation.url";
  }

  if (field.type === "number" || field.type === "slider") {
    const numeric = Number(effective.value);
    if (Number.isNaN(numeric)) {
      return "validation.range";
    }
    if (field.min !== undefined && numeric < field.min) {
      return "validation.range";
    }
    if (field.max !== undefined && numeric > field.max) {
      return "validation.range";
    }
  }

  if (field.maxLength && String(effective.value).length > field.maxLength) {
    return "validation.tooLong";
  }

  return null;
}

/* ---------- Individual controls ---------- */

function textControl(field, path, api, describedBy) {
  const type = field.type === "email" ? "email" : field.type === "tel" ? "tel" : field.type === "url" ? "url" : "text";
  return createElement("input", {
    class: "field__control",
    id: idFromPath(path),
    type,
    maxlength: field.maxLength ?? null,
    autocomplete: field.autocomplete ?? "off",
    spellcheck: field.spellcheck === false ? "false" : null,
    "aria-describedby": describedBy || null,
    value: api.get().value ?? "",
    onInput: (event) => api.set({ value: event.target.value })
  });
}

function numberControl(field, path, api, describedBy) {
  return createElement("input", {
    class: "field__control",
    id: idFromPath(path),
    type: "number",
    min: field.min ?? null,
    max: field.max ?? null,
    step: field.step ?? 1,
    inputmode: "numeric",
    "aria-describedby": describedBy || null,
    value: api.get().value ?? "",
    onInput: (event) => api.set({ value: event.target.value === "" ? "" : Number(event.target.value) })
  });
}

function textareaControl(field, path, api, describedBy) {
  const answer = api.get();
  const node = createElement("textarea", {
    class: "field__control",
    id: idFromPath(path),
    rows: field.rows ?? 4,
    maxlength: field.maxLength ?? null,
    "aria-describedby": describedBy || null,
    onInput: (event) => api.set({ value: event.target.value })
  });
  node.value = answer.value ?? "";
  return node;
}

function optionRow(inputId, inputProps, label, hint) {
  return createElement("label", { class: "option", for: inputId }, [
    createElement("input", { class: "option__control", id: inputId, ...inputProps }),
    createElement("span", { class: "option__text" }, [
      createElement("span", { class: "option__label", text: label }),
      hint ? createElement("span", { class: "option__hint", text: hint }) : null
    ])
  ]);
}

function radioControl(field, path, api, describedBy) {
  const answer = api.get();
  const group = createElement("div", { class: "field__options" });

  for (const [value, label] of optionEntries(field.optionsKey)) {
    const inputId = `${idFromPath(path)}-${value}`;
    group.append(
      optionRow(
        inputId,
        {
          type: "radio",
          name: path,
          value,
          checked: answer.value === value,
          "aria-describedby": describedBy || null,
          onChange: () => api.set({ value, unknown: false })
        },
        label
      )
    );
  }

  return group;
}

function checkboxGroupControl(field, path, api, describedBy) {
  const selected = new Set(Array.isArray(api.get().value) ? api.get().value : []);
  const group = createElement("div", { class: "field__options" });

  for (const [value, label] of optionEntries(field.optionsKey)) {
    const inputId = `${idFromPath(path)}-${value}`;
    group.append(
      optionRow(
        inputId,
        {
          type: "checkbox",
          name: path,
          value,
          checked: selected.has(value),
          "aria-describedby": describedBy || null,
          onChange: (event) => {
            if (event.target.checked) {
              selected.add(value);
            } else {
              selected.delete(value);
            }
            api.set({ value: [...selected], unknown: false });
          }
        },
        label
      )
    );
  }

  return group;
}

function selectControl(field, path, api, describedBy) {
  const answer = api.get();
  const select = createElement(
    "select",
    {
      class: "field__control",
      id: idFromPath(path),
      "aria-describedby": describedBy || null,
      onChange: (event) => api.set({ value: event.target.value, unknown: false })
    },
    [createElement("option", { value: "", text: t("questionnaire.choose") })]
  );

  for (const [value, label] of optionEntries(field.optionsKey)) {
    select.append(createElement("option", { value, text: label, selected: answer.value === value }));
  }

  return select;
}

function sliderControl(field, path, api, describedBy) {
  const answer = api.get();
  const isNoMaximum = Boolean(answer.noMaximum);
  const numberId = idFromPath(path);
  const rangeId = `${numberId}-range`;
  const noMaxId = `${numberId}-nomax`;
  const minimum = field.min ?? 0;
  const maximum = field.max ?? 5000;
  const step = field.step ?? 50;

  const valueLabel = createElement("span", { class: "slider__value", text: "" });

  const syncLabel = () => {
    if (number.disabled && noMaxId) {
      valueLabel.textContent = t("questionnaire.noMaximum");
      return;
    }
    const current = Number(number.value);
    valueLabel.textContent = Number.isFinite(current) && number.value !== ""
      ? formatCurrency(current)
      : "";
  };

  const number = createElement("input", {
    class: "field__control slider__input--number",
    type: "number",
    id: numberId,
    min: minimum,
    max: maximum,
    step,
    inputmode: "numeric",
    "aria-describedby": describedBy || null,
    value: answer.value ?? "",
    disabled: isNoMaximum,
    onInput: (event) => {
      if (event.target.value !== "") {
        range.value = event.target.value;
      }
      api.set({ value: event.target.value === "" ? "" : Number(event.target.value), noMaximum: false });
      syncLabel();
    }
  });

  const range = createElement("input", {
    class: "slider__input",
    type: "range",
    id: rangeId,
    min: minimum,
    max: maximum,
    step,
    value: Number(answer.value ?? minimum),
    disabled: isNoMaximum,
    onInput: (event) => {
      number.value = event.target.value;
      api.set({ value: Number(event.target.value), noMaximum: false });
      syncLabel();
    }
  });

  // The range has no accessible name of its own: the visible number input carries it.
  range.setAttribute("aria-hidden", "true");
  range.tabIndex = -1;

  const wrapper = createElement("div", { class: "slider" }, [
    createElement("div", { class: "slider__row" }, [range, number, valueLabel])
  ]);

  if (field.allowNoMaximum) {
    wrapper.append(
      createElement("label", { class: "option option--compact", for: noMaxId }, [
        createElement("input", {
          class: "option__control",
          type: "checkbox",
          id: noMaxId,
          checked: isNoMaximum,
          onChange: (event) => {
            const checked = event.target.checked;
            range.disabled = checked;
            number.disabled = checked;
            api.set({ value: checked ? null : Number(range.value), noMaximum: checked, unknown: false });
            syncLabel();
          }
        }),
        createElement("span", { class: "option__text", text: t("questionnaire.noMaximum") })
      ])
    );
  }

  syncLabel();
  return wrapper;
}

function repeatControl(field, path, api) {
  const container = createElement("div", { class: "repeat" });
  const minimum = field.min ?? 1;
  const maximum = field.max ?? 3;
  const initial = Array.isArray(api.get().value) ? api.get().value : [];

  if (initial.length < minimum) {
    while (initial.length < minimum) {
      initial.push({});
    }
    api.set({ value: initial });
  }

  const rerender = () => {
    const items = Array.isArray(api.get().value) ? api.get().value : [];
    container.replaceChildren();

    items.forEach((item, index) => {
      const card = createElement("fieldset", { class: "repeat__item" }, [
        createElement("legend", {
          class: "repeat__legend",
          text: t("questionnaire.repeatItem", { number: index + 1 })
        })
      ]);

      for (const subField of field.fields ?? []) {
        const subApi = {
          get: () => item[subField.id] ?? {},
          set: (patch) => {
            item[subField.id] = { ...(item[subField.id] ?? {}), ...patch };
            api.set({ value: items });
          }
        };
        card.append(
          renderField(subField, `${path}.${index}.${subField.id}`, subApi, {
            compact: true,
            hideUnknown: true
          })
        );
      }

      if (items.length > minimum) {
        card.append(
          createElement("button", {
            class: "button button--ghost button--small repeat__remove",
            type: "button",
            text: t("questionnaire.removeRepeat"),
            onClick: () => {
              items.splice(index, 1);
              api.set({ value: items });
              rerender();
            }
          })
        );
      }

      container.append(card);
    });

    if (items.length < maximum) {
      container.append(
        createElement("button", {
          class: "button button--ghost button--small",
          type: "button",
          text: t("questionnaire.addRepeat"),
          onClick: () => {
            items.push({});
            api.set({ value: items });
            rerender();
          }
        })
      );
    }
  };

  rerender();
  return container;
}

function booleanControl(field, path, api, describedBy) {
  const inputId = idFromPath(path);
  return createElement("label", { class: "option option--standalone", for: inputId }, [
    createElement("input", {
      class: "option__control",
      type: "checkbox",
      id: inputId,
      checked: api.get().value === true,
      "aria-describedby": describedBy || null,
      onChange: (event) => api.set({ value: event.target.checked, unknown: false })
    }),
    createElement("span", { class: "option__text", text: t(field.labelKey) })
  ]);
}

function presetControl(field, path, api, options) {
  const presets = Array.isArray(options.presets) ? options.presets : [];
  const current = api.get().value;
  const container = createElement("div", { class: "presets" });

  const addCard = (id, title, summary, details) => {
    const inputId = `${idFromPath(path)}-${id}`;
    container.append(
      createElement("label", { class: "preset", for: inputId }, [
        createElement("input", {
          class: "option__control",
          type: "radio",
          id: inputId,
          name: path,
          value: id,
          checked: current === id,
          onChange: () => {
            api.set({ value: id, unknown: false });
            if (typeof options.onPresetChosen === "function") {
              options.onPresetChosen(id);
            }
          }
        }),
        createElement("span", { class: "preset__text" }, [
          createElement("span", { class: "preset__title", text: title }),
          createElement("span", { class: "preset__summary", text: summary }),
          details
        ])
      ])
    );
  };

  for (const preset of presets) {
    let details = null;

    if (preset.budgetMin !== undefined && preset.budgetMax !== undefined) {
      details = createElement("span", { class: "preset__range" }, [
        createElement("span", {
          text: t("presets.range", {
            min: formatCurrency(preset.budgetMin),
            max: formatCurrency(preset.budgetMax)
          })
        })
      ]);

      // While the ranges are not validated by a professional, say so next to each.
      if (options.presetsProvisional) {
        details.append(createElement("span", { class: "badge badge--estimate", text: t("presets.provisionalBadge") }));
      }
    }

    addCard(preset.id, t(preset.nameKey), t(preset.summaryKey), details);
  }

  if (field.allowCustom) {
    addCard("custom", t("steps.preset.custom"), t("steps.preset.customSummary"), null);
  }

  // The "last updated" date only means something once the ranges are validated.
  if (options.presetsUpdatedAt && !options.presetsProvisional) {
    container.append(
      createElement("p", {
        class: "presets__meta",
        text: t("presets.updatedOn", { date: formatDate(options.presetsUpdatedAt) })
      })
    );
  }
  container.append(createElement("p", { class: "presets__warning", text: t("presets.warning") }));

  return container;
}

/**
 * Renders one field, including its label, help, control and error slot.
 * @param {object} field
 * @param {string} path Answer path
 * @param {{ get: () => object, set: (patch: object) => void }} api
 * @param {{ compact?: boolean, hideUnknown?: boolean }} [options]
 */
export function renderField(field, path, api, options = {}) {
  // Notice blocks are plain information, not answers.
  if (field.type === "notice") {
    const text = typeof options.resolveText === "function" ? options.resolveText(field.textKey) : t(field.textKey);
    return createElement("p", { class: "notice", text });
  }

  const inputId = idFromPath(path);
  const helpId = `${inputId}-help`;
  const errorId = `${inputId}-error`;
  const describedBy = [field.helpKey ? helpId : null, errorId].filter(Boolean).join(" ");

  const wrapper = createElement("div", {
    class: `field${options.compact ? " field--compact" : ""}`,
    dataset: { path }
  });

  const labelText = t(field.labelKey);
  const isGroup = field.type === "radio" || field.type === "checkbox-group";
  const inlineLabel = field.type === "boolean";
  let group = null;

  if (isGroup) {
    group = createElement("fieldset", { class: "field__group" }, [
      createElement("legend", { class: "field__label", text: labelText })
    ]);
    wrapper.append(group);
  } else if (!inlineLabel) {
    wrapper.append(createElement("label", { class: "field__label", for: inputId }, [
      createElement("span", { text: labelText }),
      field.required
        ? createElement("span", { class: "field__required", text: "*" })
        : null
    ]));
  }

  if (field.helpKey) {
    wrapper.append(
      createElement("details", { class: "help" }, [
        createElement("summary", { class: "help__summary" }, [
          createElement("span", { text: t("questionnaire.help") }),
          createElement("span", { class: "help__chevron", "aria-hidden": "true", text: "\u25BE" })
        ]),
        createElement("p", { class: "help__text", id: helpId, text: t(field.helpKey) }),
        field.helpLink
          ? createElement("p", { class: "help__link" }, [
              createElement("a", {
                href: field.helpLink.href,
                target: "_blank",
                rel: "noopener noreferrer",
                text: t(field.helpLink.labelKey || "questionnaire.learnMore")
              }),
              createElement("span", { class: "help__external", "aria-hidden": "true", text: " ↗" })
            ])
          : null
      ])
    );
  }

  let control;
  switch (field.type) {
    case "email":
    case "tel":
    case "url":
    case "text":
      control = textControl(field, path, api, describedBy);
      break;
    case "number":
      control = numberControl(field, path, api, describedBy);
      break;
    case "textarea":
      control = textareaControl(field, path, api, describedBy);
      break;
    case "radio":
      control = radioControl(field, path, api, describedBy);
      break;
    case "checkbox-group":
      control = checkboxGroupControl(field, path, api, describedBy);
      break;
    case "select":
      control = selectControl(field, path, api, describedBy);
      break;
    case "slider":
      control = sliderControl(field, path, api, describedBy);
      break;
    case "repeat":
      control = repeatControl(field, path, api);
      break;
    case "boolean":
      control = booleanControl(field, path, api, describedBy);
      break;
    case "preset":
      control = presetControl(field, path, api, options);
      break;
    default:
      control = createElement("p", { class: "field__error", text: `Unknown field type: ${field.type}` });
  }

  const controlWrapper = createElement("div", { class: "field__control-slot" }, [control]);

  if (field.unitKey) {
    controlWrapper.append(createElement("span", { class: "field__unit", text: t(field.unitKey) }));
  }

  group ? group.append(controlWrapper) : wrapper.append(controlWrapper);

  if (field.unknownAllowed !== false && !options.hideUnknown) {
    const unknownId = `${inputId}-unknown`;
    const unknownToggle = createElement("input", {
      class: "option__control",
      type: "checkbox",
      id: unknownId,
      checked: Boolean(api.get().unknown),
      onChange: (event) => {
        api.set({ unknown: event.target.checked });
        syncDisabled();
      }
    });

    wrapper.append(
      createElement("label", { class: "option option--compact", for: unknownId }, [
        unknownToggle,
        createElement("span", { class: "option__text", text: t("questionnaire.unknown") })
      ])
    );

    const syncDisabled = () => {
      const unknown = Boolean(api.get().unknown);
      wrapper.querySelectorAll("input, select, textarea").forEach((element) => {
        if (element.id !== unknownId) {
          element.disabled = unknown;
        }
      });
      wrapper.classList.toggle("field--unknown", unknown);
    };

    syncDisabled();
  }

  wrapper.append(createElement("p", { class: "field__error", id: errorId, role: "alert", hidden: true }));

  return wrapper;
}

/**
 * Shows (or hides) the error message of one field.
 * @param {HTMLElement} wrapper
 * @param {string | null} messageKey
 */
export function setFieldError(wrapper, messageKey) {
  const error = wrapper.querySelector(".field__error");
  if (!error) {
    return;
  }

  // aria-invalid is set on the real controls so assistive technologies announce
  // the problem on the field itself, not only in the message below it.
  wrapper.querySelectorAll("input, select, textarea").forEach((control) => {
    if (control.id.endsWith("-unknown")) {
      return;
    }
    if (messageKey) {
      control.setAttribute("aria-invalid", "true");
    } else {
      control.removeAttribute("aria-invalid");
    }
  });

  if (!messageKey) {
    error.hidden = true;
    error.textContent = "";
    wrapper.classList.remove("field--invalid");
    return;
  }
  error.textContent = t(messageKey);
  error.hidden = false;
  wrapper.classList.add("field--invalid");
}
