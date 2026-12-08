// @bun
// ../node_modules/zod/v4/core/core.js
var _a;
function $constructor(name, initializer, params) {
  function init(inst, def) {
    if (!inst._zod) {
      Object.defineProperty(inst, "_zod", {
        value: {
          def,
          constr: _,
          traits: new Set
        },
        enumerable: false
      });
    }
    if (inst._zod.traits.has(name)) {
      return;
    }
    inst._zod.traits.add(name);
    initializer(inst, def);
    const proto = _.prototype;
    const keys = Object.keys(proto);
    for (let i = 0;i < keys.length; i++) {
      const k = keys[i];
      if (!(k in inst)) {
        inst[k] = proto[k].bind(inst);
      }
    }
  }
  const Parent = params?.Parent ?? Object;

  class Definition extends Parent {
  }
  Object.defineProperty(Definition, "name", { value: name });
  function _(def) {
    var _a;
    const inst = params?.Parent ? new Definition : this;
    init(inst, def);
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    for (const fn of inst._zod.deferred) {
      fn();
    }
    return inst;
  }
  Object.defineProperty(_, "init", { value: init });
  Object.defineProperty(_, Symbol.hasInstance, {
    value: (inst) => {
      if (params?.Parent && inst instanceof params.Parent)
        return true;
      return inst?._zod?.traits?.has(name);
    }
  });
  Object.defineProperty(_, "name", { value: name });
  return _;
}
var $brand = Symbol("zod_brand");

class $ZodAsyncError extends Error {
  constructor() {
    super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
  }
}

class $ZodEncodeError extends Error {
  constructor(name) {
    super(`Encountered unidirectional transform during encode: ${name}`);
    this.name = "ZodEncodeError";
  }
}
(_a = globalThis).__zod_globalConfig ?? (_a.__zod_globalConfig = {});
var globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
  if (newConfig)
    Object.assign(globalConfig, newConfig);
  return globalConfig;
}
// ../node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
  const numericValues = Object.values(entries).filter((v) => typeof v === "number");
  const values = Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
  return values;
}
function jsonStringifyReplacer(_, value) {
  if (typeof value === "bigint")
    return value.toString();
  return value;
}
function cached(getter) {
  const set = false;
  return {
    get value() {
      if (!set) {
        const value = getter();
        Object.defineProperty(this, "value", { value });
        return value;
      }
      throw new Error("cached value already set");
    }
  };
}
function nullish(input) {
  return input === null || input === undefined;
}
function cleanRegex(source) {
  const start = source.startsWith("^") ? 1 : 0;
  const end = source.endsWith("$") ? source.length - 1 : source.length;
  return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
  const ratio = val / step;
  const roundedRatio = Math.round(ratio);
  const tolerance = Number.EPSILON * Math.max(Math.abs(ratio), 1);
  if (Math.abs(ratio - roundedRatio) < tolerance)
    return 0;
  return ratio - roundedRatio;
}
var EVALUATING = /* @__PURE__ */ Symbol("evaluating");
function defineLazy(object, key, getter) {
  let value = undefined;
  Object.defineProperty(object, key, {
    get() {
      if (value === EVALUATING) {
        return;
      }
      if (value === undefined) {
        value = EVALUATING;
        value = getter();
      }
      return value;
    },
    set(v) {
      Object.defineProperty(object, key, {
        value: v
      });
    },
    configurable: true
  });
}
function assignProp(target, prop, value) {
  Object.defineProperty(target, prop, {
    value,
    writable: true,
    enumerable: true,
    configurable: true
  });
}
function mergeDefs(...defs) {
  const mergedDescriptors = {};
  for (const def of defs) {
    const descriptors = Object.getOwnPropertyDescriptors(def);
    Object.assign(mergedDescriptors, descriptors);
  }
  return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
  return JSON.stringify(str);
}
function slugify(input) {
  return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject(data) {
  return typeof data === "object" && data !== null && !Array.isArray(data);
}
var allowsEval = /* @__PURE__ */ cached(() => {
  if (globalConfig.jitless) {
    return false;
  }
  if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) {
    return false;
  }
  try {
    const F = Function;
    new F("");
    return true;
  } catch (_) {
    return false;
  }
});
function isPlainObject(o) {
  if (isObject(o) === false)
    return false;
  const ctor = o.constructor;
  if (ctor === undefined)
    return true;
  if (typeof ctor !== "function")
    return true;
  const prot = ctor.prototype;
  if (isObject(prot) === false)
    return false;
  if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) {
    return false;
  }
  return true;
}
function shallowClone(o) {
  if (isPlainObject(o))
    return { ...o };
  if (Array.isArray(o))
    return [...o];
  if (o instanceof Map)
    return new Map(o);
  if (o instanceof Set)
    return new Set(o);
  return o;
}
var propertyKeyTypes = /* @__PURE__ */ new Set(["string", "number", "symbol"]);
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
  const cl = new inst._zod.constr(def ?? inst._zod.def);
  if (!def || params?.parent)
    cl._zod.parent = inst;
  return cl;
}
function normalizeParams(_params) {
  const params = _params;
  if (!params)
    return {};
  if (typeof params === "string")
    return { error: () => params };
  if (params?.message !== undefined) {
    if (params?.error !== undefined)
      throw new Error("Cannot specify both `message` and `error` params");
    params.error = params.message;
  }
  delete params.message;
  if (typeof params.error === "string")
    return { ...params, error: () => params.error };
  return params;
}
function optionalKeys(shape) {
  return Object.keys(shape).filter((k) => {
    return shape[k]._zod.optin === "optional" && shape[k]._zod.optout === "optional";
  });
}
var NUMBER_FORMAT_RANGES = {
  safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
  int32: [-2147483648, 2147483647],
  uint32: [0, 4294967295],
  float32: [-340282346638528860000000000000000000000, 340282346638528860000000000000000000000],
  float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
};
function pick(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".pick() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const newShape = {};
      for (const key in mask) {
        if (!(key in currDef.shape)) {
          throw new Error(`Unrecognized key: "${key}"`);
        }
        if (!mask[key])
          continue;
        newShape[key] = currDef.shape[key];
      }
      assignProp(this, "shape", newShape);
      return newShape;
    },
    checks: []
  });
  return clone(schema, def);
}
function omit(schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".omit() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const newShape = { ...schema._zod.def.shape };
      for (const key in mask) {
        if (!(key in currDef.shape)) {
          throw new Error(`Unrecognized key: "${key}"`);
        }
        if (!mask[key])
          continue;
        delete newShape[key];
      }
      assignProp(this, "shape", newShape);
      return newShape;
    },
    checks: []
  });
  return clone(schema, def);
}
function extend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to extend: expected a plain object");
  }
  const checks = schema._zod.def.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    const existingShape = schema._zod.def.shape;
    for (const key in shape) {
      if (Object.getOwnPropertyDescriptor(existingShape, key) !== undefined) {
        throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
      }
    }
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const _shape = { ...schema._zod.def.shape, ...shape };
      assignProp(this, "shape", _shape);
      return _shape;
    }
  });
  return clone(schema, def);
}
function safeExtend(schema, shape) {
  if (!isPlainObject(shape)) {
    throw new Error("Invalid input to safeExtend: expected a plain object");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const _shape = { ...schema._zod.def.shape, ...shape };
      assignProp(this, "shape", _shape);
      return _shape;
    }
  });
  return clone(schema, def);
}
function merge(a, b) {
  if (a._zod.def.checks?.length) {
    throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
  }
  const def = mergeDefs(a._zod.def, {
    get shape() {
      const _shape = { ...a._zod.def.shape, ...b._zod.def.shape };
      assignProp(this, "shape", _shape);
      return _shape;
    },
    get catchall() {
      return b._zod.def.catchall;
    },
    checks: b._zod.def.checks ?? []
  });
  return clone(a, def);
}
function partial(Class, schema, mask) {
  const currDef = schema._zod.def;
  const checks = currDef.checks;
  const hasChecks = checks && checks.length > 0;
  if (hasChecks) {
    throw new Error(".partial() cannot be used on object schemas containing refinements");
  }
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const oldShape = schema._zod.def.shape;
      const shape = { ...oldShape };
      if (mask) {
        for (const key in mask) {
          if (!(key in oldShape)) {
            throw new Error(`Unrecognized key: "${key}"`);
          }
          if (!mask[key])
            continue;
          shape[key] = Class ? new Class({
            type: "optional",
            innerType: oldShape[key]
          }) : oldShape[key];
        }
      } else {
        for (const key in oldShape) {
          shape[key] = Class ? new Class({
            type: "optional",
            innerType: oldShape[key]
          }) : oldShape[key];
        }
      }
      assignProp(this, "shape", shape);
      return shape;
    },
    checks: []
  });
  return clone(schema, def);
}
function required(Class, schema, mask) {
  const def = mergeDefs(schema._zod.def, {
    get shape() {
      const oldShape = schema._zod.def.shape;
      const shape = { ...oldShape };
      if (mask) {
        for (const key in mask) {
          if (!(key in shape)) {
            throw new Error(`Unrecognized key: "${key}"`);
          }
          if (!mask[key])
            continue;
          shape[key] = new Class({
            type: "nonoptional",
            innerType: oldShape[key]
          });
        }
      } else {
        for (const key in oldShape) {
          shape[key] = new Class({
            type: "nonoptional",
            innerType: oldShape[key]
          });
        }
      }
      assignProp(this, "shape", shape);
      return shape;
    }
  });
  return clone(schema, def);
}
function aborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue !== true) {
      return true;
    }
  }
  return false;
}
function explicitlyAborted(x, startIndex = 0) {
  if (x.aborted === true)
    return true;
  for (let i = startIndex;i < x.issues.length; i++) {
    if (x.issues[i]?.continue === false) {
      return true;
    }
  }
  return false;
}
function prefixIssues(path, issues) {
  return issues.map((iss) => {
    var _a;
    (_a = iss).path ?? (_a.path = []);
    iss.path.unshift(path);
    return iss;
  });
}
function unwrapMessage(message) {
  return typeof message === "string" ? message : message?.message;
}
function finalizeIssue(iss, ctx, config) {
  const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
  const { inst: _inst, continue: _continue, input: _input, ...rest } = iss;
  rest.path ?? (rest.path = []);
  rest.message = message;
  if (ctx?.reportInput) {
    rest.input = _input;
  }
  return rest;
}
function getLengthableOrigin(input) {
  if (Array.isArray(input))
    return "array";
  if (typeof input === "string")
    return "string";
  return "unknown";
}
function issue(...args) {
  const [iss, input, inst] = args;
  if (typeof iss === "string") {
    return {
      message: iss,
      code: "custom",
      input,
      inst
    };
  }
  return { ...iss };
}

// ../node_modules/zod/v4/core/errors.js
var initializer = (inst, def) => {
  inst.name = "$ZodError";
  Object.defineProperty(inst, "_zod", {
    value: inst._zod,
    enumerable: false
  });
  Object.defineProperty(inst, "issues", {
    value: def,
    enumerable: false
  });
  inst.message = JSON.stringify(def, jsonStringifyReplacer, 2);
  Object.defineProperty(inst, "toString", {
    value: () => inst.message,
    enumerable: false
  });
};
var $ZodError = $constructor("$ZodError", initializer);
var $ZodRealError = $constructor("$ZodError", initializer, { Parent: Error });
function flattenError(error, mapper = (issue) => issue.message) {
  const fieldErrors = {};
  const formErrors = [];
  for (const sub of error.issues) {
    if (sub.path.length > 0) {
      fieldErrors[sub.path[0]] = fieldErrors[sub.path[0]] || [];
      fieldErrors[sub.path[0]].push(mapper(sub));
    } else {
      formErrors.push(mapper(sub));
    }
  }
  return { formErrors, fieldErrors };
}
function formatError(error, mapper = (issue) => issue.message) {
  const fieldErrors = { _errors: [] };
  const processError = (error, path = []) => {
    for (const issue of error.issues) {
      if (issue.code === "invalid_union" && issue.errors.length) {
        issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
      } else if (issue.code === "invalid_key") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else if (issue.code === "invalid_element") {
        processError({ issues: issue.issues }, [...path, ...issue.path]);
      } else {
        const fullpath = [...path, ...issue.path];
        if (fullpath.length === 0) {
          fieldErrors._errors.push(mapper(issue));
        } else {
          let curr = fieldErrors;
          let i = 0;
          while (i < fullpath.length) {
            const el = fullpath[i];
            const terminal = i === fullpath.length - 1;
            if (!terminal) {
              curr[el] = curr[el] || { _errors: [] };
            } else {
              curr[el] = curr[el] || { _errors: [] };
              curr[el]._errors.push(mapper(issue));
            }
            curr = curr[el];
            i++;
          }
        }
      }
    }
  };
  processError(error);
  return fieldErrors;
}

// ../node_modules/zod/v4/core/parse.js
var _parse = (_Err) => (schema, value, _ctx, _params) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  if (result.issues.length) {
    const e = new (_params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
    captureStackTrace(e, _params?.callee);
    throw e;
  }
  return result.value;
};
var _parseAsync = (_Err) => async (schema, value, _ctx, params) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  if (result.issues.length) {
    const e = new (params?.Err ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
    captureStackTrace(e, params?.callee);
    throw e;
  }
  return result.value;
};
var _safeParse = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: false } : { async: false };
  const result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise) {
    throw new $ZodAsyncError;
  }
  return result.issues.length ? {
    success: false,
    error: new (_Err ?? $ZodError)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  } : { success: true, data: result.value };
};
var safeParse = /* @__PURE__ */ _safeParse($ZodRealError);
var _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, async: true } : { async: true };
  let result = schema._zod.run({ value, issues: [] }, ctx);
  if (result instanceof Promise)
    result = await result;
  return result.issues.length ? {
    success: false,
    error: new _Err(result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  } : { success: true, data: result.value };
};
var safeParseAsync = /* @__PURE__ */ _safeParseAsync($ZodRealError);
var _encode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parse(_Err)(schema, value, ctx);
};
var _decode = (_Err) => (schema, value, _ctx) => {
  return _parse(_Err)(schema, value, _ctx);
};
var _encodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _parseAsync(_Err)(schema, value, ctx);
};
var _decodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _parseAsync(_Err)(schema, value, _ctx);
};
var _safeEncode = (_Err) => (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParse(_Err)(schema, value, ctx);
};
var _safeDecode = (_Err) => (schema, value, _ctx) => {
  return _safeParse(_Err)(schema, value, _ctx);
};
var _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
  const ctx = _ctx ? { ..._ctx, direction: "backward" } : { direction: "backward" };
  return _safeParseAsync(_Err)(schema, value, ctx);
};
var _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
  return _safeParseAsync(_Err)(schema, value, _ctx);
};
// ../node_modules/zod/v4/core/regexes.js
var cuid = /^[cC][0-9a-z]{6,}$/;
var cuid2 = /^[0-9a-z]+$/;
var ulid = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
var xid = /^[0-9a-vA-V]{20}$/;
var ksuid = /^[A-Za-z0-9]{27}$/;
var nanoid = /^[a-zA-Z0-9_-]{21}$/;
var duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
var guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
var uuid = (version) => {
  if (!version)
    return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
  return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
var email = /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
var _emoji = `^(\\p{Extended_Pictographic}|\\p{Emoji_Component})+$`;
function emoji() {
  return new RegExp(_emoji, "u");
}
var ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
var cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
var cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|::|([0-9a-fA-F]{1,4})?::([0-9a-fA-F]{1,4}:?){0,6})\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
var base64url = /^[A-Za-z0-9_-]*$/;
var httpProtocol = /^https?$/;
var e164 = /^\+[1-9]\d{6,14}$/;
var dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
var date = /* @__PURE__ */ new RegExp(`^${dateSource}$`);
function timeSource(args) {
  const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
  const regex = typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
  return regex;
}
function time(args) {
  return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
  const time = timeSource({ precision: args.precision });
  const opts = ["Z"];
  if (args.local)
    opts.push("");
  if (args.offset)
    opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
  const timeRegex = `${time}(?:${opts.join("|")})`;
  return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
var string = (params) => {
  const regex = params ? `[\\s\\S]{${params?.minimum ?? 0},${params?.maximum ?? ""}}` : `[\\s\\S]*`;
  return new RegExp(`^${regex}$`);
};
var integer = /^-?\d+$/;
var number = /^-?\d+(?:\.\d+)?$/;
var boolean = /^(?:true|false)$/i;
var _null = /^null$/i;
var lowercase = /^[^A-Z]*$/;
var uppercase = /^[^a-z]*$/;

// ../node_modules/zod/v4/core/checks.js
var $ZodCheck = /* @__PURE__ */ $constructor("$ZodCheck", (inst, def) => {
  var _a;
  inst._zod ?? (inst._zod = {});
  inst._zod.def = def;
  (_a = inst._zod).onattach ?? (_a.onattach = []);
});
var numericOriginMap = {
  number: "number",
  bigint: "bigint",
  object: "date"
};
var $ZodCheckLessThan = /* @__PURE__ */ $constructor("$ZodCheckLessThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    const curr = (def.inclusive ? bag.maximum : bag.exclusiveMaximum) ?? Number.POSITIVE_INFINITY;
    if (def.value < curr) {
      if (def.inclusive)
        bag.maximum = def.value;
      else
        bag.exclusiveMaximum = def.value;
    }
  });
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value <= def.value : payload.value < def.value) {
      return;
    }
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckGreaterThan = /* @__PURE__ */ $constructor("$ZodCheckGreaterThan", (inst, def) => {
  $ZodCheck.init(inst, def);
  const origin = numericOriginMap[typeof def.value];
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    const curr = (def.inclusive ? bag.minimum : bag.exclusiveMinimum) ?? Number.NEGATIVE_INFINITY;
    if (def.value > curr) {
      if (def.inclusive)
        bag.minimum = def.value;
      else
        bag.exclusiveMinimum = def.value;
    }
  });
  inst._zod.check = (payload) => {
    if (def.inclusive ? payload.value >= def.value : payload.value > def.value) {
      return;
    }
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
      input: payload.value,
      inclusive: def.inclusive,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMultipleOf = /* @__PURE__ */ $constructor("$ZodCheckMultipleOf", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.onattach.push((inst) => {
    var _a;
    (_a = inst._zod.bag).multipleOf ?? (_a.multipleOf = def.value);
  });
  inst._zod.check = (payload) => {
    if (typeof payload.value !== typeof def.value)
      throw new Error("Cannot mix number and bigint in multiple_of check.");
    const isMultiple = typeof payload.value === "bigint" ? payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0;
    if (isMultiple)
      return;
    payload.issues.push({
      origin: typeof payload.value,
      code: "not_multiple_of",
      divisor: def.value,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckNumberFormat = /* @__PURE__ */ $constructor("$ZodCheckNumberFormat", (inst, def) => {
  $ZodCheck.init(inst, def);
  def.format = def.format || "float64";
  const isInt = def.format?.includes("int");
  const origin = isInt ? "int" : "number";
  const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.format = def.format;
    bag.minimum = minimum;
    bag.maximum = maximum;
    if (isInt)
      bag.pattern = integer;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    if (isInt) {
      if (!Number.isInteger(input)) {
        payload.issues.push({
          expected: origin,
          format: def.format,
          code: "invalid_type",
          continue: false,
          input,
          inst
        });
        return;
      }
      if (!Number.isSafeInteger(input)) {
        if (input > 0) {
          payload.issues.push({
            input,
            code: "too_big",
            maximum: Number.MAX_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        } else {
          payload.issues.push({
            input,
            code: "too_small",
            minimum: Number.MIN_SAFE_INTEGER,
            note: "Integers must be within the safe integer range.",
            inst,
            origin,
            inclusive: true,
            continue: !def.abort
          });
        }
        return;
      }
    }
    if (input < minimum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_small",
        minimum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
    if (input > maximum) {
      payload.issues.push({
        origin: "number",
        input,
        code: "too_big",
        maximum,
        inclusive: true,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCheckMaxLength = /* @__PURE__ */ $constructor("$ZodCheckMaxLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== undefined;
  });
  inst._zod.onattach.push((inst) => {
    const curr = inst._zod.bag.maximum ?? Number.POSITIVE_INFINITY;
    if (def.maximum < curr)
      inst._zod.bag.maximum = def.maximum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length <= def.maximum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_big",
      maximum: def.maximum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckMinLength = /* @__PURE__ */ $constructor("$ZodCheckMinLength", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== undefined;
  });
  inst._zod.onattach.push((inst) => {
    const curr = inst._zod.bag.minimum ?? Number.NEGATIVE_INFINITY;
    if (def.minimum > curr)
      inst._zod.bag.minimum = def.minimum;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length >= def.minimum)
      return;
    const origin = getLengthableOrigin(input);
    payload.issues.push({
      origin,
      code: "too_small",
      minimum: def.minimum,
      inclusive: true,
      input,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLengthEquals = /* @__PURE__ */ $constructor("$ZodCheckLengthEquals", (inst, def) => {
  var _a;
  $ZodCheck.init(inst, def);
  (_a = inst._zod.def).when ?? (_a.when = (payload) => {
    const val = payload.value;
    return !nullish(val) && val.length !== undefined;
  });
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.minimum = def.length;
    bag.maximum = def.length;
    bag.length = def.length;
  });
  inst._zod.check = (payload) => {
    const input = payload.value;
    const length = input.length;
    if (length === def.length)
      return;
    const origin = getLengthableOrigin(input);
    const tooBig = length > def.length;
    payload.issues.push({
      origin,
      ...tooBig ? { code: "too_big", maximum: def.length } : { code: "too_small", minimum: def.length },
      inclusive: true,
      exact: true,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStringFormat = /* @__PURE__ */ $constructor("$ZodCheckStringFormat", (inst, def) => {
  var _a, _b;
  $ZodCheck.init(inst, def);
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.format = def.format;
    if (def.pattern) {
      bag.patterns ?? (bag.patterns = new Set);
      bag.patterns.add(def.pattern);
    }
  });
  if (def.pattern)
    (_a = inst._zod).check ?? (_a.check = (payload) => {
      def.pattern.lastIndex = 0;
      if (def.pattern.test(payload.value))
        return;
      payload.issues.push({
        origin: "string",
        code: "invalid_format",
        format: def.format,
        input: payload.value,
        ...def.pattern ? { pattern: def.pattern.toString() } : {},
        inst,
        continue: !def.abort
      });
    });
  else
    (_b = inst._zod).check ?? (_b.check = () => {});
});
var $ZodCheckRegex = /* @__PURE__ */ $constructor("$ZodCheckRegex", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    def.pattern.lastIndex = 0;
    if (def.pattern.test(payload.value))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "regex",
      input: payload.value,
      pattern: def.pattern.toString(),
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckLowerCase = /* @__PURE__ */ $constructor("$ZodCheckLowerCase", (inst, def) => {
  def.pattern ?? (def.pattern = lowercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckUpperCase = /* @__PURE__ */ $constructor("$ZodCheckUpperCase", (inst, def) => {
  def.pattern ?? (def.pattern = uppercase);
  $ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckIncludes = /* @__PURE__ */ $constructor("$ZodCheckIncludes", (inst, def) => {
  $ZodCheck.init(inst, def);
  const escapedRegex = escapeRegex(def.includes);
  const pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position}}${escapedRegex}` : escapedRegex);
  def.pattern = pattern;
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.patterns ?? (bag.patterns = new Set);
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.includes(def.includes, def.position))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "includes",
      includes: def.includes,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckStartsWith = /* @__PURE__ */ $constructor("$ZodCheckStartsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.patterns ?? (bag.patterns = new Set);
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.startsWith(def.prefix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "starts_with",
      prefix: def.prefix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckEndsWith = /* @__PURE__ */ $constructor("$ZodCheckEndsWith", (inst, def) => {
  $ZodCheck.init(inst, def);
  const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
  def.pattern ?? (def.pattern = pattern);
  inst._zod.onattach.push((inst) => {
    const bag = inst._zod.bag;
    bag.patterns ?? (bag.patterns = new Set);
    bag.patterns.add(pattern);
  });
  inst._zod.check = (payload) => {
    if (payload.value.endsWith(def.suffix))
      return;
    payload.issues.push({
      origin: "string",
      code: "invalid_format",
      format: "ends_with",
      suffix: def.suffix,
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodCheckOverwrite = /* @__PURE__ */ $constructor("$ZodCheckOverwrite", (inst, def) => {
  $ZodCheck.init(inst, def);
  inst._zod.check = (payload) => {
    payload.value = def.tx(payload.value);
  };
});

// ../node_modules/zod/v4/core/doc.js
class Doc {
  constructor(args = []) {
    this.content = [];
    this.indent = 0;
    if (this)
      this.args = args;
  }
  indented(fn) {
    this.indent += 1;
    fn(this);
    this.indent -= 1;
  }
  write(arg) {
    if (typeof arg === "function") {
      arg(this, { execution: "sync" });
      arg(this, { execution: "async" });
      return;
    }
    const content = arg;
    const lines = content.split(`
`).filter((x) => x);
    const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
    const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
    for (const line of dedented) {
      this.content.push(line);
    }
  }
  compile() {
    const F = Function;
    const args = this?.args;
    const content = this?.content ?? [``];
    const lines = [...content.map((x) => `  ${x}`)];
    return new F(...args, lines.join(`
`));
  }
}

// ../node_modules/zod/v4/core/versions.js
var version = {
  major: 4,
  minor: 4,
  patch: 3
};

// ../node_modules/zod/v4/core/schemas.js
var $ZodType = /* @__PURE__ */ $constructor("$ZodType", (inst, def) => {
  var _a;
  inst ?? (inst = {});
  inst._zod.def = def;
  inst._zod.bag = inst._zod.bag || {};
  inst._zod.version = version;
  const checks = [...inst._zod.def.checks ?? []];
  if (inst._zod.traits.has("$ZodCheck")) {
    checks.unshift(inst);
  }
  for (const ch of checks) {
    for (const fn of ch._zod.onattach) {
      fn(inst);
    }
  }
  if (checks.length === 0) {
    (_a = inst._zod).deferred ?? (_a.deferred = []);
    inst._zod.deferred?.push(() => {
      inst._zod.run = inst._zod.parse;
    });
  } else {
    const runChecks = (payload, checks, ctx) => {
      let isAborted = aborted(payload);
      let asyncResult;
      for (const ch of checks) {
        if (ch._zod.def.when) {
          if (explicitlyAborted(payload))
            continue;
          const shouldRun = ch._zod.def.when(payload);
          if (!shouldRun)
            continue;
        } else if (isAborted) {
          continue;
        }
        const currLen = payload.issues.length;
        const _ = ch._zod.check(payload);
        if (_ instanceof Promise && ctx?.async === false) {
          throw new $ZodAsyncError;
        }
        if (asyncResult || _ instanceof Promise) {
          asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
            await _;
            const nextLen = payload.issues.length;
            if (nextLen === currLen)
              return;
            if (!isAborted)
              isAborted = aborted(payload, currLen);
          });
        } else {
          const nextLen = payload.issues.length;
          if (nextLen === currLen)
            continue;
          if (!isAborted)
            isAborted = aborted(payload, currLen);
        }
      }
      if (asyncResult) {
        return asyncResult.then(() => {
          return payload;
        });
      }
      return payload;
    };
    const handleCanaryResult = (canary, payload, ctx) => {
      if (aborted(canary)) {
        canary.aborted = true;
        return canary;
      }
      const checkResult = runChecks(payload, checks, ctx);
      if (checkResult instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
      }
      return inst._zod.parse(checkResult, ctx);
    };
    inst._zod.run = (payload, ctx) => {
      if (ctx.skipChecks) {
        return inst._zod.parse(payload, ctx);
      }
      if (ctx.direction === "backward") {
        const canary = inst._zod.parse({ value: payload.value, issues: [] }, { ...ctx, skipChecks: true });
        if (canary instanceof Promise) {
          return canary.then((canary) => {
            return handleCanaryResult(canary, payload, ctx);
          });
        }
        return handleCanaryResult(canary, payload, ctx);
      }
      const result = inst._zod.parse(payload, ctx);
      if (result instanceof Promise) {
        if (ctx.async === false)
          throw new $ZodAsyncError;
        return result.then((result) => runChecks(result, checks, ctx));
      }
      return runChecks(result, checks, ctx);
    };
  }
  defineLazy(inst, "~standard", () => ({
    validate: (value) => {
      try {
        const r = safeParse(inst, value);
        return r.success ? { value: r.data } : { issues: r.error?.issues };
      } catch (_) {
        return safeParseAsync(inst, value).then((r) => r.success ? { value: r.data } : { issues: r.error?.issues });
      }
    },
    vendor: "zod",
    version: 1
  }));
});
var $ZodString = /* @__PURE__ */ $constructor("$ZodString", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = [...inst?._zod.bag?.patterns ?? []].pop() ?? string(inst._zod.bag);
  inst._zod.parse = (payload, _) => {
    if (def.coerce)
      try {
        payload.value = String(payload.value);
      } catch (_) {}
    if (typeof payload.value === "string")
      return payload;
    payload.issues.push({
      expected: "string",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
var $ZodStringFormat = /* @__PURE__ */ $constructor("$ZodStringFormat", (inst, def) => {
  $ZodCheckStringFormat.init(inst, def);
  $ZodString.init(inst, def);
});
var $ZodGUID = /* @__PURE__ */ $constructor("$ZodGUID", (inst, def) => {
  def.pattern ?? (def.pattern = guid);
  $ZodStringFormat.init(inst, def);
});
var $ZodUUID = /* @__PURE__ */ $constructor("$ZodUUID", (inst, def) => {
  if (def.version) {
    const versionMap = {
      v1: 1,
      v2: 2,
      v3: 3,
      v4: 4,
      v5: 5,
      v6: 6,
      v7: 7,
      v8: 8
    };
    const v = versionMap[def.version];
    if (v === undefined)
      throw new Error(`Invalid UUID version: "${def.version}"`);
    def.pattern ?? (def.pattern = uuid(v));
  } else
    def.pattern ?? (def.pattern = uuid());
  $ZodStringFormat.init(inst, def);
});
var $ZodEmail = /* @__PURE__ */ $constructor("$ZodEmail", (inst, def) => {
  def.pattern ?? (def.pattern = email);
  $ZodStringFormat.init(inst, def);
});
var $ZodURL = /* @__PURE__ */ $constructor("$ZodURL", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    try {
      const trimmed = payload.value.trim();
      if (!def.normalize && def.protocol?.source === httpProtocol.source) {
        if (!/^https?:\/\//i.test(trimmed)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid URL format",
            input: payload.value,
            inst,
            continue: !def.abort
          });
          return;
        }
      }
      const url = new URL(trimmed);
      if (def.hostname) {
        def.hostname.lastIndex = 0;
        if (!def.hostname.test(url.hostname)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid hostname",
            pattern: def.hostname.source,
            input: payload.value,
            inst,
            continue: !def.abort
          });
        }
      }
      if (def.protocol) {
        def.protocol.lastIndex = 0;
        if (!def.protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol)) {
          payload.issues.push({
            code: "invalid_format",
            format: "url",
            note: "Invalid protocol",
            pattern: def.protocol.source,
            input: payload.value,
            inst,
            continue: !def.abort
          });
        }
      }
      if (def.normalize) {
        payload.value = url.href;
      } else {
        payload.value = trimmed;
      }
      return;
    } catch (_) {
      payload.issues.push({
        code: "invalid_format",
        format: "url",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodEmoji = /* @__PURE__ */ $constructor("$ZodEmoji", (inst, def) => {
  def.pattern ?? (def.pattern = emoji());
  $ZodStringFormat.init(inst, def);
});
var $ZodNanoID = /* @__PURE__ */ $constructor("$ZodNanoID", (inst, def) => {
  def.pattern ?? (def.pattern = nanoid);
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID = /* @__PURE__ */ $constructor("$ZodCUID", (inst, def) => {
  def.pattern ?? (def.pattern = cuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodCUID2 = /* @__PURE__ */ $constructor("$ZodCUID2", (inst, def) => {
  def.pattern ?? (def.pattern = cuid2);
  $ZodStringFormat.init(inst, def);
});
var $ZodULID = /* @__PURE__ */ $constructor("$ZodULID", (inst, def) => {
  def.pattern ?? (def.pattern = ulid);
  $ZodStringFormat.init(inst, def);
});
var $ZodXID = /* @__PURE__ */ $constructor("$ZodXID", (inst, def) => {
  def.pattern ?? (def.pattern = xid);
  $ZodStringFormat.init(inst, def);
});
var $ZodKSUID = /* @__PURE__ */ $constructor("$ZodKSUID", (inst, def) => {
  def.pattern ?? (def.pattern = ksuid);
  $ZodStringFormat.init(inst, def);
});
var $ZodISODateTime = /* @__PURE__ */ $constructor("$ZodISODateTime", (inst, def) => {
  def.pattern ?? (def.pattern = datetime(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODate = /* @__PURE__ */ $constructor("$ZodISODate", (inst, def) => {
  def.pattern ?? (def.pattern = date);
  $ZodStringFormat.init(inst, def);
});
var $ZodISOTime = /* @__PURE__ */ $constructor("$ZodISOTime", (inst, def) => {
  def.pattern ?? (def.pattern = time(def));
  $ZodStringFormat.init(inst, def);
});
var $ZodISODuration = /* @__PURE__ */ $constructor("$ZodISODuration", (inst, def) => {
  def.pattern ?? (def.pattern = duration);
  $ZodStringFormat.init(inst, def);
});
var $ZodIPv4 = /* @__PURE__ */ $constructor("$ZodIPv4", (inst, def) => {
  def.pattern ?? (def.pattern = ipv4);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.format = `ipv4`;
});
var $ZodIPv6 = /* @__PURE__ */ $constructor("$ZodIPv6", (inst, def) => {
  def.pattern ?? (def.pattern = ipv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.format = `ipv6`;
  inst._zod.check = (payload) => {
    try {
      new URL(`http://[${payload.value}]`);
    } catch {
      payload.issues.push({
        code: "invalid_format",
        format: "ipv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
var $ZodCIDRv4 = /* @__PURE__ */ $constructor("$ZodCIDRv4", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv4);
  $ZodStringFormat.init(inst, def);
});
var $ZodCIDRv6 = /* @__PURE__ */ $constructor("$ZodCIDRv6", (inst, def) => {
  def.pattern ?? (def.pattern = cidrv6);
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    const parts = payload.value.split("/");
    try {
      if (parts.length !== 2)
        throw new Error;
      const [address, prefix] = parts;
      if (!prefix)
        throw new Error;
      const prefixNum = Number(prefix);
      if (`${prefixNum}` !== prefix)
        throw new Error;
      if (prefixNum < 0 || prefixNum > 128)
        throw new Error;
      new URL(`http://[${address}]`);
    } catch {
      payload.issues.push({
        code: "invalid_format",
        format: "cidrv6",
        input: payload.value,
        inst,
        continue: !def.abort
      });
    }
  };
});
function isValidBase64(data) {
  if (data === "")
    return true;
  if (/\s/.test(data))
    return false;
  if (data.length % 4 !== 0)
    return false;
  try {
    atob(data);
    return true;
  } catch {
    return false;
  }
}
var $ZodBase64 = /* @__PURE__ */ $constructor("$ZodBase64", (inst, def) => {
  def.pattern ?? (def.pattern = base64);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.contentEncoding = "base64";
  inst._zod.check = (payload) => {
    if (isValidBase64(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
function isValidBase64URL(data) {
  if (!base64url.test(data))
    return false;
  const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return isValidBase64(padded);
}
var $ZodBase64URL = /* @__PURE__ */ $constructor("$ZodBase64URL", (inst, def) => {
  def.pattern ?? (def.pattern = base64url);
  $ZodStringFormat.init(inst, def);
  inst._zod.bag.contentEncoding = "base64url";
  inst._zod.check = (payload) => {
    if (isValidBase64URL(payload.value))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "base64url",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodE164 = /* @__PURE__ */ $constructor("$ZodE164", (inst, def) => {
  def.pattern ?? (def.pattern = e164);
  $ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
  try {
    const tokensParts = token.split(".");
    if (tokensParts.length !== 3)
      return false;
    const [header] = tokensParts;
    if (!header)
      return false;
    const parsedHeader = JSON.parse(atob(header));
    if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT")
      return false;
    if (!parsedHeader.alg)
      return false;
    if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm))
      return false;
    return true;
  } catch {
    return false;
  }
}
var $ZodJWT = /* @__PURE__ */ $constructor("$ZodJWT", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  inst._zod.check = (payload) => {
    if (isValidJWT(payload.value, def.alg))
      return;
    payload.issues.push({
      code: "invalid_format",
      format: "jwt",
      input: payload.value,
      inst,
      continue: !def.abort
    });
  };
});
var $ZodNumber = /* @__PURE__ */ $constructor("$ZodNumber", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = inst._zod.bag.pattern ?? number;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Number(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) {
      return payload;
    }
    const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? "Infinity" : undefined : undefined;
    payload.issues.push({
      expected: "number",
      code: "invalid_type",
      input,
      inst,
      ...received ? { received } : {}
    });
    return payload;
  };
});
var $ZodNumberFormat = /* @__PURE__ */ $constructor("$ZodNumberFormat", (inst, def) => {
  $ZodCheckNumberFormat.init(inst, def);
  $ZodNumber.init(inst, def);
});
var $ZodBoolean = /* @__PURE__ */ $constructor("$ZodBoolean", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = boolean;
  inst._zod.parse = (payload, _ctx) => {
    if (def.coerce)
      try {
        payload.value = Boolean(payload.value);
      } catch (_) {}
    const input = payload.value;
    if (typeof input === "boolean")
      return payload;
    payload.issues.push({
      expected: "boolean",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodNull = /* @__PURE__ */ $constructor("$ZodNull", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.pattern = _null;
  inst._zod.values = new Set([null]);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (input === null)
      return payload;
    payload.issues.push({
      expected: "null",
      code: "invalid_type",
      input,
      inst
    });
    return payload;
  };
});
var $ZodUnknown = /* @__PURE__ */ $constructor("$ZodUnknown", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload) => payload;
});
var $ZodNever = /* @__PURE__ */ $constructor("$ZodNever", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _ctx) => {
    payload.issues.push({
      expected: "never",
      code: "invalid_type",
      input: payload.value,
      inst
    });
    return payload;
  };
});
function handleArrayResult(result, final, index) {
  if (result.issues.length) {
    final.issues.push(...prefixIssues(index, result.issues));
  }
  final.value[index] = result.value;
}
var $ZodArray = /* @__PURE__ */ $constructor("$ZodArray", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!Array.isArray(input)) {
      payload.issues.push({
        expected: "array",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = Array(input.length);
    const proms = [];
    for (let i = 0;i < input.length; i++) {
      const item = input[i];
      const result = def.element._zod.run({
        value: item,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        proms.push(result.then((result) => handleArrayResult(result, payload, i)));
      } else {
        handleArrayResult(result, payload, i);
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
function handlePropertyResult(result, final, key, input, isOptionalIn, isOptionalOut) {
  const isPresent = key in input;
  if (result.issues.length) {
    if (isOptionalIn && isOptionalOut && !isPresent) {
      return;
    }
    final.issues.push(...prefixIssues(key, result.issues));
  }
  if (!isPresent && !isOptionalIn) {
    if (!result.issues.length) {
      final.issues.push({
        code: "invalid_type",
        expected: "nonoptional",
        input: undefined,
        path: [key]
      });
    }
    return;
  }
  if (result.value === undefined) {
    if (isPresent) {
      final.value[key] = undefined;
    }
  } else {
    final.value[key] = result.value;
  }
}
function normalizeDef(def) {
  const keys = Object.keys(def.shape);
  for (const k of keys) {
    if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) {
      throw new Error(`Invalid element at key "${k}": expected a Zod schema`);
    }
  }
  const okeys = optionalKeys(def.shape);
  return {
    ...def,
    keys,
    keySet: new Set(keys),
    numKeys: keys.length,
    optionalKeys: new Set(okeys)
  };
}
function handleCatchall(proms, input, payload, ctx, def, inst) {
  const unrecognized = [];
  const keySet = def.keySet;
  const _catchall = def.catchall._zod;
  const t = _catchall.def.type;
  const isOptionalIn = _catchall.optin === "optional";
  const isOptionalOut = _catchall.optout === "optional";
  for (const key in input) {
    if (key === "__proto__")
      continue;
    if (keySet.has(key))
      continue;
    if (t === "never") {
      unrecognized.push(key);
      continue;
    }
    const r = _catchall.run({ value: input[key], issues: [] }, ctx);
    if (r instanceof Promise) {
      proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut)));
    } else {
      handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut);
    }
  }
  if (unrecognized.length) {
    payload.issues.push({
      code: "unrecognized_keys",
      keys: unrecognized,
      input,
      inst
    });
  }
  if (!proms.length)
    return payload;
  return Promise.all(proms).then(() => {
    return payload;
  });
}
var $ZodObject = /* @__PURE__ */ $constructor("$ZodObject", (inst, def) => {
  $ZodType.init(inst, def);
  const desc = Object.getOwnPropertyDescriptor(def, "shape");
  if (!desc?.get) {
    const sh = def.shape;
    Object.defineProperty(def, "shape", {
      get: () => {
        const newSh = { ...sh };
        Object.defineProperty(def, "shape", {
          value: newSh
        });
        return newSh;
      }
    });
  }
  const _normalized = cached(() => normalizeDef(def));
  defineLazy(inst._zod, "propValues", () => {
    const shape = def.shape;
    const propValues = {};
    for (const key in shape) {
      const field = shape[key]._zod;
      if (field.values) {
        propValues[key] ?? (propValues[key] = new Set);
        for (const v of field.values)
          propValues[key].add(v);
      }
    }
    return propValues;
  });
  const isObject2 = isObject;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    payload.value = {};
    const proms = [];
    const shape = value.shape;
    for (const key of value.keys) {
      const el = shape[key];
      const isOptionalIn = el._zod.optin === "optional";
      const isOptionalOut = el._zod.optout === "optional";
      const r = el._zod.run({ value: input[key], issues: [] }, ctx);
      if (r instanceof Promise) {
        proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut)));
      } else {
        handlePropertyResult(r, payload, key, input, isOptionalIn, isOptionalOut);
      }
    }
    if (!catchall) {
      return proms.length ? Promise.all(proms).then(() => payload) : payload;
    }
    return handleCatchall(proms, input, payload, ctx, _normalized.value, inst);
  };
});
var $ZodObjectJIT = /* @__PURE__ */ $constructor("$ZodObjectJIT", (inst, def) => {
  $ZodObject.init(inst, def);
  const superParse = inst._zod.parse;
  const _normalized = cached(() => normalizeDef(def));
  const generateFastpass = (shape) => {
    const doc = new Doc(["shape", "payload", "ctx"]);
    const normalized = _normalized.value;
    const parseStr = (key) => {
      const k = esc(key);
      return `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
    };
    doc.write(`const input = payload.value;`);
    const ids = Object.create(null);
    let counter = 0;
    for (const key of normalized.keys) {
      ids[key] = `key_${counter++}`;
    }
    doc.write(`const newResult = {};`);
    for (const key of normalized.keys) {
      const id = ids[key];
      const k = esc(key);
      const schema = shape[key];
      const isOptionalIn = schema?._zod?.optin === "optional";
      const isOptionalOut = schema?._zod?.optout === "optional";
      doc.write(`const ${id} = ${parseStr(key)};`);
      if (isOptionalIn && isOptionalOut) {
        doc.write(`
        if (${id}.issues.length) {
          if (${k} in input) {
            payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
              ...iss,
              path: iss.path ? [${k}, ...iss.path] : [${k}]
            })));
          }
        }
        
        if (${id}.value === undefined) {
          if (${k} in input) {
            newResult[${k}] = undefined;
          }
        } else {
          newResult[${k}] = ${id}.value;
        }
        
      `);
      } else if (!isOptionalIn) {
        doc.write(`
        const ${id}_present = ${k} in input;
        if (${id}.issues.length) {
          payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
            ...iss,
            path: iss.path ? [${k}, ...iss.path] : [${k}]
          })));
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
        }

        if (${id}_present) {
          if (${id}.value === undefined) {
            newResult[${k}] = undefined;
          } else {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
      } else {
        doc.write(`
        if (${id}.issues.length) {
          payload.issues = payload.issues.concat(${id}.issues.map(iss => ({
            ...iss,
            path: iss.path ? [${k}, ...iss.path] : [${k}]
          })));
        }
        
        if (${id}.value === undefined) {
          if (${k} in input) {
            newResult[${k}] = undefined;
          }
        } else {
          newResult[${k}] = ${id}.value;
        }
        
      `);
      }
    }
    doc.write(`payload.value = newResult;`);
    doc.write(`return payload;`);
    const fn = doc.compile();
    return (payload, ctx) => fn(shape, payload, ctx);
  };
  let fastpass;
  const isObject2 = isObject;
  const jit = !globalConfig.jitless;
  const allowsEval2 = allowsEval;
  const fastEnabled = jit && allowsEval2.value;
  const catchall = def.catchall;
  let value;
  inst._zod.parse = (payload, ctx) => {
    value ?? (value = _normalized.value);
    const input = payload.value;
    if (!isObject2(input)) {
      payload.issues.push({
        expected: "object",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
      if (!fastpass)
        fastpass = generateFastpass(def.shape);
      payload = fastpass(payload, ctx);
      if (!catchall)
        return payload;
      return handleCatchall([], input, payload, ctx, value, inst);
    }
    return superParse(payload, ctx);
  };
});
function handleUnionResults(results, final, inst, ctx) {
  for (const result of results) {
    if (result.issues.length === 0) {
      final.value = result.value;
      return final;
    }
  }
  const nonaborted = results.filter((r) => !aborted(r));
  if (nonaborted.length === 1) {
    final.value = nonaborted[0].value;
    return nonaborted[0];
  }
  final.issues.push({
    code: "invalid_union",
    input: final.value,
    inst,
    errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
  });
  return final;
}
var $ZodUnion = /* @__PURE__ */ $constructor("$ZodUnion", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.options.some((o) => o._zod.optin === "optional") ? "optional" : undefined);
  defineLazy(inst._zod, "optout", () => def.options.some((o) => o._zod.optout === "optional") ? "optional" : undefined);
  defineLazy(inst._zod, "values", () => {
    if (def.options.every((o) => o._zod.values)) {
      return new Set(def.options.flatMap((option) => Array.from(option._zod.values)));
    }
    return;
  });
  defineLazy(inst._zod, "pattern", () => {
    if (def.options.every((o) => o._zod.pattern)) {
      const patterns = def.options.map((o) => o._zod.pattern);
      return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
    }
    return;
  });
  const first = def.options.length === 1 ? def.options[0]._zod.run : null;
  inst._zod.parse = (payload, ctx) => {
    if (first) {
      return first(payload, ctx);
    }
    let async = false;
    const results = [];
    for (const option of def.options) {
      const result = option._zod.run({
        value: payload.value,
        issues: []
      }, ctx);
      if (result instanceof Promise) {
        results.push(result);
        async = true;
      } else {
        if (result.issues.length === 0)
          return result;
        results.push(result);
      }
    }
    if (!async)
      return handleUnionResults(results, payload, inst, ctx);
    return Promise.all(results).then((results) => {
      return handleUnionResults(results, payload, inst, ctx);
    });
  };
});
var $ZodIntersection = /* @__PURE__ */ $constructor("$ZodIntersection", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    const left = def.left._zod.run({ value: input, issues: [] }, ctx);
    const right = def.right._zod.run({ value: input, issues: [] }, ctx);
    const async = left instanceof Promise || right instanceof Promise;
    if (async) {
      return Promise.all([left, right]).then(([left, right]) => {
        return handleIntersectionResults(payload, left, right);
      });
    }
    return handleIntersectionResults(payload, left, right);
  };
});
function mergeValues(a, b) {
  if (a === b) {
    return { valid: true, data: a };
  }
  if (a instanceof Date && b instanceof Date && +a === +b) {
    return { valid: true, data: a };
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const bKeys = Object.keys(b);
    const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
    const newObj = { ...a, ...b };
    for (const key of sharedKeys) {
      const sharedValue = mergeValues(a[key], b[key]);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
        };
      }
      newObj[key] = sharedValue.data;
    }
    return { valid: true, data: newObj };
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return { valid: false, mergeErrorPath: [] };
    }
    const newArray = [];
    for (let index = 0;index < a.length; index++) {
      const itemA = a[index];
      const itemB = b[index];
      const sharedValue = mergeValues(itemA, itemB);
      if (!sharedValue.valid) {
        return {
          valid: false,
          mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
        };
      }
      newArray.push(sharedValue.data);
    }
    return { valid: true, data: newArray };
  }
  return { valid: false, mergeErrorPath: [] };
}
function handleIntersectionResults(result, left, right) {
  const unrecKeys = new Map;
  let unrecIssue;
  for (const iss of left.issues) {
    if (iss.code === "unrecognized_keys") {
      unrecIssue ?? (unrecIssue = iss);
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).l = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  for (const iss of right.issues) {
    if (iss.code === "unrecognized_keys") {
      for (const k of iss.keys) {
        if (!unrecKeys.has(k))
          unrecKeys.set(k, {});
        unrecKeys.get(k).r = true;
      }
    } else {
      result.issues.push(iss);
    }
  }
  const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
  if (bothKeys.length && unrecIssue) {
    result.issues.push({ ...unrecIssue, keys: bothKeys });
  }
  if (aborted(result))
    return result;
  const merged = mergeValues(left.value, right.value);
  if (!merged.valid) {
    throw new Error(`Unmergable intersection. Error path: ` + `${JSON.stringify(merged.mergeErrorPath)}`);
  }
  result.value = merged.data;
  return result;
}
var $ZodRecord = /* @__PURE__ */ $constructor("$ZodRecord", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, ctx) => {
    const input = payload.value;
    if (!isPlainObject(input)) {
      payload.issues.push({
        expected: "record",
        code: "invalid_type",
        input,
        inst
      });
      return payload;
    }
    const proms = [];
    const values = def.keyType._zod.values;
    if (values) {
      payload.value = {};
      const recordKeys = new Set;
      for (const key of values) {
        if (typeof key === "string" || typeof key === "number" || typeof key === "symbol") {
          recordKeys.add(typeof key === "number" ? key.toString() : key);
          const keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
          if (keyResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (keyResult.issues.length) {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
            continue;
          }
          const outKey = keyResult.value;
          const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
          if (result instanceof Promise) {
            proms.push(result.then((result) => {
              if (result.issues.length) {
                payload.issues.push(...prefixIssues(key, result.issues));
              }
              payload.value[outKey] = result.value;
            }));
          } else {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[outKey] = result.value;
          }
        }
      }
      let unrecognized;
      for (const key in input) {
        if (!recordKeys.has(key)) {
          unrecognized = unrecognized ?? [];
          unrecognized.push(key);
        }
      }
      if (unrecognized && unrecognized.length > 0) {
        payload.issues.push({
          code: "unrecognized_keys",
          input,
          inst,
          keys: unrecognized
        });
      }
    } else {
      payload.value = {};
      for (const key of Reflect.ownKeys(input)) {
        if (key === "__proto__")
          continue;
        if (!Object.prototype.propertyIsEnumerable.call(input, key))
          continue;
        let keyResult = def.keyType._zod.run({ value: key, issues: [] }, ctx);
        if (keyResult instanceof Promise) {
          throw new Error("Async schemas not supported in object keys currently");
        }
        const checkNumericKey = typeof key === "string" && number.test(key) && keyResult.issues.length;
        if (checkNumericKey) {
          const retryResult = def.keyType._zod.run({ value: Number(key), issues: [] }, ctx);
          if (retryResult instanceof Promise) {
            throw new Error("Async schemas not supported in object keys currently");
          }
          if (retryResult.issues.length === 0) {
            keyResult = retryResult;
          }
        }
        if (keyResult.issues.length) {
          if (def.mode === "loose") {
            payload.value[key] = input[key];
          } else {
            payload.issues.push({
              code: "invalid_key",
              origin: "record",
              issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
              input: key,
              path: [key],
              inst
            });
          }
          continue;
        }
        const result = def.valueType._zod.run({ value: input[key], issues: [] }, ctx);
        if (result instanceof Promise) {
          proms.push(result.then((result) => {
            if (result.issues.length) {
              payload.issues.push(...prefixIssues(key, result.issues));
            }
            payload.value[keyResult.value] = result.value;
          }));
        } else {
          if (result.issues.length) {
            payload.issues.push(...prefixIssues(key, result.issues));
          }
          payload.value[keyResult.value] = result.value;
        }
      }
    }
    if (proms.length) {
      return Promise.all(proms).then(() => payload);
    }
    return payload;
  };
});
var $ZodEnum = /* @__PURE__ */ $constructor("$ZodEnum", (inst, def) => {
  $ZodType.init(inst, def);
  const values = getEnumValues(def.entries);
  const valuesSet = new Set(values);
  inst._zod.values = valuesSet;
  inst._zod.pattern = new RegExp(`^(${values.filter((k) => propertyKeyTypes.has(typeof k)).map((o) => typeof o === "string" ? escapeRegex(o) : o.toString()).join("|")})$`);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (valuesSet.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodLiteral = /* @__PURE__ */ $constructor("$ZodLiteral", (inst, def) => {
  $ZodType.init(inst, def);
  if (def.values.length === 0) {
    throw new Error("Cannot create literal schema with no valid values");
  }
  const values = new Set(def.values);
  inst._zod.values = values;
  inst._zod.pattern = new RegExp(`^(${def.values.map((o) => typeof o === "string" ? escapeRegex(o) : o ? escapeRegex(o.toString()) : String(o)).join("|")})$`);
  inst._zod.parse = (payload, _ctx) => {
    const input = payload.value;
    if (values.has(input)) {
      return payload;
    }
    payload.issues.push({
      code: "invalid_value",
      values: def.values,
      input,
      inst
    });
    return payload;
  };
});
var $ZodTransform = /* @__PURE__ */ $constructor("$ZodTransform", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    const _out = def.transform(payload.value, payload);
    if (ctx.async) {
      const output = _out instanceof Promise ? _out : Promise.resolve(_out);
      return output.then((output) => {
        payload.value = output;
        payload.fallback = true;
        return payload;
      });
    }
    if (_out instanceof Promise) {
      throw new $ZodAsyncError;
    }
    payload.value = _out;
    payload.fallback = true;
    return payload;
  };
});
function handleOptionalResult(result, input) {
  if (input === undefined && (result.issues.length || result.fallback)) {
    return { issues: [], value: undefined };
  }
  return result;
}
var $ZodOptional = /* @__PURE__ */ $constructor("$ZodOptional", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  inst._zod.optout = "optional";
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? new Set([...def.innerType._zod.values, undefined]) : undefined;
  });
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (def.innerType._zod.optin === "optional") {
      const input = payload.value;
      const result = def.innerType._zod.run(payload, ctx);
      if (result instanceof Promise)
        return result.then((r) => handleOptionalResult(r, input));
      return handleOptionalResult(result, input);
    }
    if (payload.value === undefined) {
      return payload;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodExactOptional = /* @__PURE__ */ $constructor("$ZodExactOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "pattern", () => def.innerType._zod.pattern);
  inst._zod.parse = (payload, ctx) => {
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNullable = /* @__PURE__ */ $constructor("$ZodNullable", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "optin", () => def.innerType._zod.optin);
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "pattern", () => {
    const pattern = def.innerType._zod.pattern;
    return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : undefined;
  });
  defineLazy(inst._zod, "values", () => {
    return def.innerType._zod.values ? new Set([...def.innerType._zod.values, null]) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    if (payload.value === null)
      return payload;
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodDefault = /* @__PURE__ */ $constructor("$ZodDefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
      return payload;
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleDefaultResult(result, def));
    }
    return handleDefaultResult(result, def);
  };
});
function handleDefaultResult(payload, def) {
  if (payload.value === undefined) {
    payload.value = def.defaultValue;
  }
  return payload;
}
var $ZodPrefault = /* @__PURE__ */ $constructor("$ZodPrefault", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    if (payload.value === undefined) {
      payload.value = def.defaultValue;
    }
    return def.innerType._zod.run(payload, ctx);
  };
});
var $ZodNonOptional = /* @__PURE__ */ $constructor("$ZodNonOptional", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => {
    const v = def.innerType._zod.values;
    return v ? new Set([...v].filter((x) => x !== undefined)) : undefined;
  });
  inst._zod.parse = (payload, ctx) => {
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => handleNonOptionalResult(result, inst));
    }
    return handleNonOptionalResult(result, inst);
  };
});
function handleNonOptionalResult(payload, inst) {
  if (!payload.issues.length && payload.value === undefined) {
    payload.issues.push({
      code: "invalid_type",
      expected: "nonoptional",
      input: payload.value,
      inst
    });
  }
  return payload;
}
var $ZodCatch = /* @__PURE__ */ $constructor("$ZodCatch", (inst, def) => {
  $ZodType.init(inst, def);
  inst._zod.optin = "optional";
  defineLazy(inst._zod, "optout", () => def.innerType._zod.optout);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then((result) => {
        payload.value = result.value;
        if (result.issues.length) {
          payload.value = def.catchValue({
            ...payload,
            error: {
              issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config()))
            },
            input: payload.value
          });
          payload.issues = [];
          payload.fallback = true;
        }
        return payload;
      });
    }
    payload.value = result.value;
    if (result.issues.length) {
      payload.value = def.catchValue({
        ...payload,
        error: {
          issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config()))
        },
        input: payload.value
      });
      payload.issues = [];
      payload.fallback = true;
    }
    return payload;
  };
});
var $ZodPipe = /* @__PURE__ */ $constructor("$ZodPipe", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "values", () => def.in._zod.values);
  defineLazy(inst._zod, "optin", () => def.in._zod.optin);
  defineLazy(inst._zod, "optout", () => def.out._zod.optout);
  defineLazy(inst._zod, "propValues", () => def.in._zod.propValues);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      const right = def.out._zod.run(payload, ctx);
      if (right instanceof Promise) {
        return right.then((right) => handlePipeResult(right, def.in, ctx));
      }
      return handlePipeResult(right, def.in, ctx);
    }
    const left = def.in._zod.run(payload, ctx);
    if (left instanceof Promise) {
      return left.then((left) => handlePipeResult(left, def.out, ctx));
    }
    return handlePipeResult(left, def.out, ctx);
  };
});
function handlePipeResult(left, next, ctx) {
  if (left.issues.length) {
    left.aborted = true;
    return left;
  }
  return next._zod.run({ value: left.value, issues: left.issues, fallback: left.fallback }, ctx);
}
var $ZodReadonly = /* @__PURE__ */ $constructor("$ZodReadonly", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "propValues", () => def.innerType._zod.propValues);
  defineLazy(inst._zod, "values", () => def.innerType._zod.values);
  defineLazy(inst._zod, "optin", () => def.innerType?._zod?.optin);
  defineLazy(inst._zod, "optout", () => def.innerType?._zod?.optout);
  inst._zod.parse = (payload, ctx) => {
    if (ctx.direction === "backward") {
      return def.innerType._zod.run(payload, ctx);
    }
    const result = def.innerType._zod.run(payload, ctx);
    if (result instanceof Promise) {
      return result.then(handleReadonlyResult);
    }
    return handleReadonlyResult(result);
  };
});
function handleReadonlyResult(payload) {
  payload.value = Object.freeze(payload.value);
  return payload;
}
var $ZodLazy = /* @__PURE__ */ $constructor("$ZodLazy", (inst, def) => {
  $ZodType.init(inst, def);
  defineLazy(inst._zod, "innerType", () => {
    const d = def;
    if (!d._cachedInner)
      d._cachedInner = def.getter();
    return d._cachedInner;
  });
  defineLazy(inst._zod, "pattern", () => inst._zod.innerType?._zod?.pattern);
  defineLazy(inst._zod, "propValues", () => inst._zod.innerType?._zod?.propValues);
  defineLazy(inst._zod, "optin", () => inst._zod.innerType?._zod?.optin ?? undefined);
  defineLazy(inst._zod, "optout", () => inst._zod.innerType?._zod?.optout ?? undefined);
  inst._zod.parse = (payload, ctx) => {
    const inner = inst._zod.innerType;
    return inner._zod.run(payload, ctx);
  };
});
var $ZodCustom = /* @__PURE__ */ $constructor("$ZodCustom", (inst, def) => {
  $ZodCheck.init(inst, def);
  $ZodType.init(inst, def);
  inst._zod.parse = (payload, _) => {
    return payload;
  };
  inst._zod.check = (payload) => {
    const input = payload.value;
    const r = def.fn(input);
    if (r instanceof Promise) {
      return r.then((r) => handleRefineResult(r, payload, input, inst));
    }
    handleRefineResult(r, payload, input, inst);
    return;
  };
});
function handleRefineResult(result, payload, input, inst) {
  if (!result) {
    const _iss = {
      code: "custom",
      input,
      inst,
      path: [...inst._zod.def.path ?? []],
      continue: !inst._zod.def.abort
    };
    if (inst._zod.def.params)
      _iss.params = inst._zod.def.params;
    payload.issues.push(issue(_iss));
  }
}
// ../node_modules/zod/v4/core/registries.js
var _a2;
var $output = Symbol("ZodOutput");
var $input = Symbol("ZodInput");

class $ZodRegistry {
  constructor() {
    this._map = new WeakMap;
    this._idmap = new Map;
  }
  add(schema, ..._meta) {
    const meta = _meta[0];
    this._map.set(schema, meta);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.set(meta.id, schema);
    }
    return this;
  }
  clear() {
    this._map = new WeakMap;
    this._idmap = new Map;
    return this;
  }
  remove(schema) {
    const meta = this._map.get(schema);
    if (meta && typeof meta === "object" && "id" in meta) {
      this._idmap.delete(meta.id);
    }
    this._map.delete(schema);
    return this;
  }
  get(schema) {
    const p = schema._zod.parent;
    if (p) {
      const pm = { ...this.get(p) ?? {} };
      delete pm.id;
      const f = { ...pm, ...this._map.get(schema) };
      return Object.keys(f).length ? f : undefined;
    }
    return this._map.get(schema);
  }
  has(schema) {
    return this._map.has(schema);
  }
}
function registry() {
  return new $ZodRegistry;
}
(_a2 = globalThis).__zod_globalRegistry ?? (_a2.__zod_globalRegistry = registry());
var globalRegistry = globalThis.__zod_globalRegistry;
// ../node_modules/zod/v4/core/api.js
function _string(Class, params) {
  return new Class({
    type: "string",
    ...normalizeParams(params)
  });
}
function _email(Class, params) {
  return new Class({
    type: "string",
    format: "email",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _guid(Class, params) {
  return new Class({
    type: "string",
    format: "guid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _uuid(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _uuidv4(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v4",
    ...normalizeParams(params)
  });
}
function _uuidv6(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v6",
    ...normalizeParams(params)
  });
}
function _uuidv7(Class, params) {
  return new Class({
    type: "string",
    format: "uuid",
    check: "string_format",
    abort: false,
    version: "v7",
    ...normalizeParams(params)
  });
}
function _url(Class, params) {
  return new Class({
    type: "string",
    format: "url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _emoji2(Class, params) {
  return new Class({
    type: "string",
    format: "emoji",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _nanoid(Class, params) {
  return new Class({
    type: "string",
    format: "nanoid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cuid(Class, params) {
  return new Class({
    type: "string",
    format: "cuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cuid2(Class, params) {
  return new Class({
    type: "string",
    format: "cuid2",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ulid(Class, params) {
  return new Class({
    type: "string",
    format: "ulid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _xid(Class, params) {
  return new Class({
    type: "string",
    format: "xid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ksuid(Class, params) {
  return new Class({
    type: "string",
    format: "ksuid",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ipv4(Class, params) {
  return new Class({
    type: "string",
    format: "ipv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _ipv6(Class, params) {
  return new Class({
    type: "string",
    format: "ipv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cidrv4(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv4",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _cidrv6(Class, params) {
  return new Class({
    type: "string",
    format: "cidrv6",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _base64(Class, params) {
  return new Class({
    type: "string",
    format: "base64",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _base64url(Class, params) {
  return new Class({
    type: "string",
    format: "base64url",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _e164(Class, params) {
  return new Class({
    type: "string",
    format: "e164",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _jwt(Class, params) {
  return new Class({
    type: "string",
    format: "jwt",
    check: "string_format",
    abort: false,
    ...normalizeParams(params)
  });
}
function _isoDateTime(Class, params) {
  return new Class({
    type: "string",
    format: "datetime",
    check: "string_format",
    offset: false,
    local: false,
    precision: null,
    ...normalizeParams(params)
  });
}
function _isoDate(Class, params) {
  return new Class({
    type: "string",
    format: "date",
    check: "string_format",
    ...normalizeParams(params)
  });
}
function _isoTime(Class, params) {
  return new Class({
    type: "string",
    format: "time",
    check: "string_format",
    precision: null,
    ...normalizeParams(params)
  });
}
function _isoDuration(Class, params) {
  return new Class({
    type: "string",
    format: "duration",
    check: "string_format",
    ...normalizeParams(params)
  });
}
function _number(Class, params) {
  return new Class({
    type: "number",
    checks: [],
    ...normalizeParams(params)
  });
}
function _int(Class, params) {
  return new Class({
    type: "number",
    check: "number_format",
    abort: false,
    format: "safeint",
    ...normalizeParams(params)
  });
}
function _boolean(Class, params) {
  return new Class({
    type: "boolean",
    ...normalizeParams(params)
  });
}
function _null2(Class, params) {
  return new Class({
    type: "null",
    ...normalizeParams(params)
  });
}
function _unknown(Class) {
  return new Class({
    type: "unknown"
  });
}
function _never(Class, params) {
  return new Class({
    type: "never",
    ...normalizeParams(params)
  });
}
function _lt(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
function _lte(value, params) {
  return new $ZodCheckLessThan({
    check: "less_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
function _gt(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: false
  });
}
function _gte(value, params) {
  return new $ZodCheckGreaterThan({
    check: "greater_than",
    ...normalizeParams(params),
    value,
    inclusive: true
  });
}
function _multipleOf(value, params) {
  return new $ZodCheckMultipleOf({
    check: "multiple_of",
    ...normalizeParams(params),
    value
  });
}
function _maxLength(maximum, params) {
  const ch = new $ZodCheckMaxLength({
    check: "max_length",
    ...normalizeParams(params),
    maximum
  });
  return ch;
}
function _minLength(minimum, params) {
  return new $ZodCheckMinLength({
    check: "min_length",
    ...normalizeParams(params),
    minimum
  });
}
function _length(length, params) {
  return new $ZodCheckLengthEquals({
    check: "length_equals",
    ...normalizeParams(params),
    length
  });
}
function _regex(pattern, params) {
  return new $ZodCheckRegex({
    check: "string_format",
    format: "regex",
    ...normalizeParams(params),
    pattern
  });
}
function _lowercase(params) {
  return new $ZodCheckLowerCase({
    check: "string_format",
    format: "lowercase",
    ...normalizeParams(params)
  });
}
function _uppercase(params) {
  return new $ZodCheckUpperCase({
    check: "string_format",
    format: "uppercase",
    ...normalizeParams(params)
  });
}
function _includes(includes, params) {
  return new $ZodCheckIncludes({
    check: "string_format",
    format: "includes",
    ...normalizeParams(params),
    includes
  });
}
function _startsWith(prefix, params) {
  return new $ZodCheckStartsWith({
    check: "string_format",
    format: "starts_with",
    ...normalizeParams(params),
    prefix
  });
}
function _endsWith(suffix, params) {
  return new $ZodCheckEndsWith({
    check: "string_format",
    format: "ends_with",
    ...normalizeParams(params),
    suffix
  });
}
function _overwrite(tx) {
  return new $ZodCheckOverwrite({
    check: "overwrite",
    tx
  });
}
function _normalize(form) {
  return _overwrite((input) => input.normalize(form));
}
function _trim() {
  return _overwrite((input) => input.trim());
}
function _toLowerCase() {
  return _overwrite((input) => input.toLowerCase());
}
function _toUpperCase() {
  return _overwrite((input) => input.toUpperCase());
}
function _slugify() {
  return _overwrite((input) => slugify(input));
}
function _array(Class, element, params) {
  return new Class({
    type: "array",
    element,
    ...normalizeParams(params)
  });
}
function _refine(Class, fn, _params) {
  const schema = new Class({
    type: "custom",
    check: "custom",
    fn,
    ...normalizeParams(_params)
  });
  return schema;
}
function _superRefine(fn, params) {
  const ch = _check((payload) => {
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, ch._zod.def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = ch);
        _issue.continue ?? (_issue.continue = !ch._zod.def.abort);
        payload.issues.push(issue(_issue));
      }
    };
    return fn(payload.value, payload);
  }, params);
  return ch;
}
function _check(fn, params) {
  const ch = new $ZodCheck({
    check: "custom",
    ...normalizeParams(params)
  });
  ch._zod.check = fn;
  return ch;
}
// ../node_modules/zod/v4/core/to-json-schema.js
function initializeContext(params) {
  let target = params?.target ?? "draft-2020-12";
  if (target === "draft-4")
    target = "draft-04";
  if (target === "draft-7")
    target = "draft-07";
  return {
    processors: params.processors ?? {},
    metadataRegistry: params?.metadata ?? globalRegistry,
    target,
    unrepresentable: params?.unrepresentable ?? "throw",
    override: params?.override ?? (() => {}),
    io: params?.io ?? "output",
    counter: 0,
    seen: new Map,
    cycles: params?.cycles ?? "ref",
    reused: params?.reused ?? "inline",
    external: params?.external ?? undefined
  };
}
function process(schema, ctx, _params = { path: [], schemaPath: [] }) {
  var _a;
  const def = schema._zod.def;
  const seen = ctx.seen.get(schema);
  if (seen) {
    seen.count++;
    const isCycle = _params.schemaPath.includes(schema);
    if (isCycle) {
      seen.cycle = _params.path;
    }
    return seen.schema;
  }
  const result = { schema: {}, count: 1, cycle: undefined, path: _params.path };
  ctx.seen.set(schema, result);
  const overrideSchema = schema._zod.toJSONSchema?.();
  if (overrideSchema) {
    result.schema = overrideSchema;
  } else {
    const params = {
      ..._params,
      schemaPath: [..._params.schemaPath, schema],
      path: _params.path
    };
    if (schema._zod.processJSONSchema) {
      schema._zod.processJSONSchema(ctx, result.schema, params);
    } else {
      const _json = result.schema;
      const processor = ctx.processors[def.type];
      if (!processor) {
        throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
      }
      processor(schema, ctx, _json, params);
    }
    const parent = schema._zod.parent;
    if (parent) {
      if (!result.ref)
        result.ref = parent;
      process(parent, ctx, params);
      ctx.seen.get(parent).isParent = true;
    }
  }
  const meta = ctx.metadataRegistry.get(schema);
  if (meta)
    Object.assign(result.schema, meta);
  if (ctx.io === "input" && isTransforming(schema)) {
    delete result.schema.examples;
    delete result.schema.default;
  }
  if (ctx.io === "input" && "_prefault" in result.schema)
    (_a = result.schema).default ?? (_a.default = result.schema._prefault);
  delete result.schema._prefault;
  const _result = ctx.seen.get(schema);
  return _result.schema;
}
function extractDefs(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const idToSchema = new Map;
  for (const entry of ctx.seen.entries()) {
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      const existing = idToSchema.get(id);
      if (existing && existing !== entry[0]) {
        throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
      }
      idToSchema.set(id, entry[0]);
    }
  }
  const makeURI = (entry) => {
    const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
    if (ctx.external) {
      const externalId = ctx.external.registry.get(entry[0])?.id;
      const uriGenerator = ctx.external.uri ?? ((id) => id);
      if (externalId) {
        return { ref: uriGenerator(externalId) };
      }
      const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
      entry[1].defId = id;
      return { defId: id, ref: `${uriGenerator("__shared")}#/${defsSegment}/${id}` };
    }
    if (entry[1] === root) {
      return { ref: "#" };
    }
    const uriPrefix = `#`;
    const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
    const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
    return { defId, ref: defUriPrefix + defId };
  };
  const extractToDef = (entry) => {
    if (entry[1].schema.$ref) {
      return;
    }
    const seen = entry[1];
    const { ref, defId } = makeURI(entry);
    seen.def = { ...seen.schema };
    if (defId)
      seen.defId = defId;
    const schema = seen.schema;
    for (const key in schema) {
      delete schema[key];
    }
    schema.$ref = ref;
  };
  if (ctx.cycles === "throw") {
    for (const entry of ctx.seen.entries()) {
      const seen = entry[1];
      if (seen.cycle) {
        throw new Error("Cycle detected: " + `#/${seen.cycle?.join("/")}/<root>` + '\n\nSet the `cycles` parameter to `"ref"` to resolve cyclical schemas with defs.');
      }
    }
  }
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (schema === entry[0]) {
      extractToDef(entry);
      continue;
    }
    if (ctx.external) {
      const ext = ctx.external.registry.get(entry[0])?.id;
      if (schema !== entry[0] && ext) {
        extractToDef(entry);
        continue;
      }
    }
    const id = ctx.metadataRegistry.get(entry[0])?.id;
    if (id) {
      extractToDef(entry);
      continue;
    }
    if (seen.cycle) {
      extractToDef(entry);
      continue;
    }
    if (seen.count > 1) {
      if (ctx.reused === "ref") {
        extractToDef(entry);
        continue;
      }
    }
  }
}
function finalize(ctx, schema) {
  const root = ctx.seen.get(schema);
  if (!root)
    throw new Error("Unprocessed schema. This is a bug in Zod.");
  const flattenRef = (zodSchema) => {
    const seen = ctx.seen.get(zodSchema);
    if (seen.ref === null)
      return;
    const schema = seen.def ?? seen.schema;
    const _cached = { ...schema };
    const ref = seen.ref;
    seen.ref = null;
    if (ref) {
      flattenRef(ref);
      const refSeen = ctx.seen.get(ref);
      const refSchema = refSeen.schema;
      if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
        schema.allOf = schema.allOf ?? [];
        schema.allOf.push(refSchema);
      } else {
        Object.assign(schema, refSchema);
      }
      Object.assign(schema, _cached);
      const isParentRef = zodSchema._zod.parent === ref;
      if (isParentRef) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (!(key in _cached)) {
            delete schema[key];
          }
        }
      }
      if (refSchema.$ref && refSeen.def) {
        for (const key in schema) {
          if (key === "$ref" || key === "allOf")
            continue;
          if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) {
            delete schema[key];
          }
        }
      }
    }
    const parent = zodSchema._zod.parent;
    if (parent && parent !== ref) {
      flattenRef(parent);
      const parentSeen = ctx.seen.get(parent);
      if (parentSeen?.schema.$ref) {
        schema.$ref = parentSeen.schema.$ref;
        if (parentSeen.def) {
          for (const key in schema) {
            if (key === "$ref" || key === "allOf")
              continue;
            if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) {
              delete schema[key];
            }
          }
        }
      }
    }
    ctx.override({
      zodSchema,
      jsonSchema: schema,
      path: seen.path ?? []
    });
  };
  for (const entry of [...ctx.seen.entries()].reverse()) {
    flattenRef(entry[0]);
  }
  const result = {};
  if (ctx.target === "draft-2020-12") {
    result.$schema = "https://json-schema.org/draft/2020-12/schema";
  } else if (ctx.target === "draft-07") {
    result.$schema = "http://json-schema.org/draft-07/schema#";
  } else if (ctx.target === "draft-04") {
    result.$schema = "http://json-schema.org/draft-04/schema#";
  } else if (ctx.target === "openapi-3.0") {}
  if (ctx.external?.uri) {
    const id = ctx.external.registry.get(schema)?.id;
    if (!id)
      throw new Error("Schema is missing an `id` property");
    result.$id = ctx.external.uri(id);
  }
  Object.assign(result, root.def ?? root.schema);
  const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
  if (rootMetaId !== undefined && result.id === rootMetaId)
    delete result.id;
  const defs = ctx.external?.defs ?? {};
  for (const entry of ctx.seen.entries()) {
    const seen = entry[1];
    if (seen.def && seen.defId) {
      if (seen.def.id === seen.defId)
        delete seen.def.id;
      defs[seen.defId] = seen.def;
    }
  }
  if (ctx.external) {} else {
    if (Object.keys(defs).length > 0) {
      if (ctx.target === "draft-2020-12") {
        result.$defs = defs;
      } else {
        result.definitions = defs;
      }
    }
  }
  try {
    const finalized = JSON.parse(JSON.stringify(result));
    Object.defineProperty(finalized, "~standard", {
      value: {
        ...schema["~standard"],
        jsonSchema: {
          input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
          output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
        }
      },
      enumerable: false,
      writable: false
    });
    return finalized;
  } catch (_err) {
    throw new Error("Error converting schema to JSON.");
  }
}
function isTransforming(_schema, _ctx) {
  const ctx = _ctx ?? { seen: new Set };
  if (ctx.seen.has(_schema))
    return false;
  ctx.seen.add(_schema);
  const def = _schema._zod.def;
  if (def.type === "transform")
    return true;
  if (def.type === "array")
    return isTransforming(def.element, ctx);
  if (def.type === "set")
    return isTransforming(def.valueType, ctx);
  if (def.type === "lazy")
    return isTransforming(def.getter(), ctx);
  if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault") {
    return isTransforming(def.innerType, ctx);
  }
  if (def.type === "intersection") {
    return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
  }
  if (def.type === "record" || def.type === "map") {
    return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
  }
  if (def.type === "pipe") {
    if (_schema._zod.traits.has("$ZodCodec"))
      return true;
    return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
  }
  if (def.type === "object") {
    for (const key in def.shape) {
      if (isTransforming(def.shape[key], ctx))
        return true;
    }
    return false;
  }
  if (def.type === "union") {
    for (const option of def.options) {
      if (isTransforming(option, ctx))
        return true;
    }
    return false;
  }
  if (def.type === "tuple") {
    for (const item of def.items) {
      if (isTransforming(item, ctx))
        return true;
    }
    if (def.rest && isTransforming(def.rest, ctx))
      return true;
    return false;
  }
  return false;
}
var createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
  const ctx = initializeContext({ ...params, processors });
  process(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
var createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
  const { libraryOptions, target } = params ?? {};
  const ctx = initializeContext({ ...libraryOptions ?? {}, target, io, processors });
  process(schema, ctx);
  extractDefs(ctx, schema);
  return finalize(ctx, schema);
};
// ../node_modules/zod/v4/core/json-schema-processors.js
var formatMap = {
  guid: "uuid",
  url: "uri",
  datetime: "date-time",
  json_string: "json-string",
  regex: ""
};
var stringProcessor = (schema, ctx, _json, _params) => {
  const json = _json;
  json.type = "string";
  const { minimum, maximum, format, patterns, contentEncoding } = schema._zod.bag;
  if (typeof minimum === "number")
    json.minLength = minimum;
  if (typeof maximum === "number")
    json.maxLength = maximum;
  if (format) {
    json.format = formatMap[format] ?? format;
    if (json.format === "")
      delete json.format;
    if (format === "time") {
      delete json.format;
    }
  }
  if (contentEncoding)
    json.contentEncoding = contentEncoding;
  if (patterns && patterns.size > 0) {
    const regexes = [...patterns];
    if (regexes.length === 1)
      json.pattern = regexes[0].source;
    else if (regexes.length > 1) {
      json.allOf = [
        ...regexes.map((regex) => ({
          ...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
          pattern: regex.source
        }))
      ];
    }
  }
};
var numberProcessor = (schema, ctx, _json, _params) => {
  const json = _json;
  const { minimum, maximum, format, multipleOf, exclusiveMaximum, exclusiveMinimum } = schema._zod.bag;
  if (typeof format === "string" && format.includes("int"))
    json.type = "integer";
  else
    json.type = "number";
  const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
  const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
  const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
  if (exMin) {
    if (legacy) {
      json.minimum = exclusiveMinimum;
      json.exclusiveMinimum = true;
    } else {
      json.exclusiveMinimum = exclusiveMinimum;
    }
  } else if (typeof minimum === "number") {
    json.minimum = minimum;
  }
  if (exMax) {
    if (legacy) {
      json.maximum = exclusiveMaximum;
      json.exclusiveMaximum = true;
    } else {
      json.exclusiveMaximum = exclusiveMaximum;
    }
  } else if (typeof maximum === "number") {
    json.maximum = maximum;
  }
  if (typeof multipleOf === "number")
    json.multipleOf = multipleOf;
};
var booleanProcessor = (_schema, _ctx, json, _params) => {
  json.type = "boolean";
};
var nullProcessor = (_schema, ctx, json, _params) => {
  if (ctx.target === "openapi-3.0") {
    json.type = "string";
    json.nullable = true;
    json.enum = [null];
  } else {
    json.type = "null";
  }
};
var neverProcessor = (_schema, _ctx, json, _params) => {
  json.not = {};
};
var unknownProcessor = (_schema, _ctx, _json, _params) => {};
var enumProcessor = (schema, _ctx, json, _params) => {
  const def = schema._zod.def;
  const values = getEnumValues(def.entries);
  if (values.every((v) => typeof v === "number"))
    json.type = "number";
  if (values.every((v) => typeof v === "string"))
    json.type = "string";
  json.enum = values;
};
var literalProcessor = (schema, ctx, json, _params) => {
  const def = schema._zod.def;
  const vals = [];
  for (const val of def.values) {
    if (val === undefined) {
      if (ctx.unrepresentable === "throw") {
        throw new Error("Literal `undefined` cannot be represented in JSON Schema");
      }
    } else if (typeof val === "bigint") {
      if (ctx.unrepresentable === "throw") {
        throw new Error("BigInt literals cannot be represented in JSON Schema");
      } else {
        vals.push(Number(val));
      }
    } else {
      vals.push(val);
    }
  }
  if (vals.length === 0) {} else if (vals.length === 1) {
    const val = vals[0];
    json.type = val === null ? "null" : typeof val;
    if (ctx.target === "draft-04" || ctx.target === "openapi-3.0") {
      json.enum = [val];
    } else {
      json.const = val;
    }
  } else {
    if (vals.every((v) => typeof v === "number"))
      json.type = "number";
    if (vals.every((v) => typeof v === "string"))
      json.type = "string";
    if (vals.every((v) => typeof v === "boolean"))
      json.type = "boolean";
    if (vals.every((v) => v === null))
      json.type = "null";
    json.enum = vals;
  }
};
var customProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Custom types cannot be represented in JSON Schema");
  }
};
var transformProcessor = (_schema, ctx, _json, _params) => {
  if (ctx.unrepresentable === "throw") {
    throw new Error("Transforms cannot be represented in JSON Schema");
  }
};
var arrayProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  const { minimum, maximum } = schema._zod.bag;
  if (typeof minimum === "number")
    json.minItems = minimum;
  if (typeof maximum === "number")
    json.maxItems = maximum;
  json.type = "array";
  json.items = process(def.element, ctx, {
    ...params,
    path: [...params.path, "items"]
  });
};
var objectProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "object";
  json.properties = {};
  const shape = def.shape;
  for (const key in shape) {
    json.properties[key] = process(shape[key], ctx, {
      ...params,
      path: [...params.path, "properties", key]
    });
  }
  const allKeys = new Set(Object.keys(shape));
  const requiredKeys = new Set([...allKeys].filter((key) => {
    const v = def.shape[key]._zod;
    if (ctx.io === "input") {
      return v.optin === undefined;
    } else {
      return v.optout === undefined;
    }
  }));
  if (requiredKeys.size > 0) {
    json.required = Array.from(requiredKeys);
  }
  if (def.catchall?._zod.def.type === "never") {
    json.additionalProperties = false;
  } else if (!def.catchall) {
    if (ctx.io === "output")
      json.additionalProperties = false;
  } else if (def.catchall) {
    json.additionalProperties = process(def.catchall, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
};
var unionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const isExclusive = def.inclusive === false;
  const options = def.options.map((x, i) => process(x, ctx, {
    ...params,
    path: [...params.path, isExclusive ? "oneOf" : "anyOf", i]
  }));
  if (isExclusive) {
    json.oneOf = options;
  } else {
    json.anyOf = options;
  }
};
var intersectionProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const a = process(def.left, ctx, {
    ...params,
    path: [...params.path, "allOf", 0]
  });
  const b = process(def.right, ctx, {
    ...params,
    path: [...params.path, "allOf", 1]
  });
  const isSimpleIntersection = (val) => ("allOf" in val) && Object.keys(val).length === 1;
  const allOf = [
    ...isSimpleIntersection(a) ? a.allOf : [a],
    ...isSimpleIntersection(b) ? b.allOf : [b]
  ];
  json.allOf = allOf;
};
var recordProcessor = (schema, ctx, _json, params) => {
  const json = _json;
  const def = schema._zod.def;
  json.type = "object";
  const keyType = def.keyType;
  const keyBag = keyType._zod.bag;
  const patterns = keyBag?.patterns;
  if (def.mode === "loose" && patterns && patterns.size > 0) {
    const valueSchema = process(def.valueType, ctx, {
      ...params,
      path: [...params.path, "patternProperties", "*"]
    });
    json.patternProperties = {};
    for (const pattern of patterns) {
      json.patternProperties[pattern.source] = valueSchema;
    }
  } else {
    if (ctx.target === "draft-07" || ctx.target === "draft-2020-12") {
      json.propertyNames = process(def.keyType, ctx, {
        ...params,
        path: [...params.path, "propertyNames"]
      });
    }
    json.additionalProperties = process(def.valueType, ctx, {
      ...params,
      path: [...params.path, "additionalProperties"]
    });
  }
  const keyValues = keyType._zod.values;
  if (keyValues) {
    const validKeyValues = [...keyValues].filter((v) => typeof v === "string" || typeof v === "number");
    if (validKeyValues.length > 0) {
      json.required = validKeyValues;
    }
  }
};
var nullableProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  const inner = process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  if (ctx.target === "openapi-3.0") {
    seen.ref = def.innerType;
    json.nullable = true;
  } else {
    json.anyOf = [inner, { type: "null" }];
  }
};
var nonoptionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
var defaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json.default = JSON.parse(JSON.stringify(def.defaultValue));
};
var prefaultProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  if (ctx.io === "input")
    json._prefault = JSON.parse(JSON.stringify(def.defaultValue));
};
var catchProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  let catchValue;
  try {
    catchValue = def.catchValue(undefined);
  } catch {
    throw new Error("Dynamic catch values are not supported in JSON Schema");
  }
  json.default = catchValue;
};
var pipeProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  const inIsTransform = def.in._zod.traits.has("$ZodTransform");
  const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
  process(innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = innerType;
};
var readonlyProcessor = (schema, ctx, json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
  json.readOnly = true;
};
var optionalProcessor = (schema, ctx, _json, params) => {
  const def = schema._zod.def;
  process(def.innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = def.innerType;
};
var lazyProcessor = (schema, ctx, _json, params) => {
  const innerType = schema._zod.innerType;
  process(innerType, ctx, params);
  const seen = ctx.seen.get(schema);
  seen.ref = innerType;
};
// ../node_modules/zod/v4/classic/iso.js
var ZodISODateTime = /* @__PURE__ */ $constructor("ZodISODateTime", (inst, def) => {
  $ZodISODateTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function datetime2(params) {
  return _isoDateTime(ZodISODateTime, params);
}
var ZodISODate = /* @__PURE__ */ $constructor("ZodISODate", (inst, def) => {
  $ZodISODate.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function date2(params) {
  return _isoDate(ZodISODate, params);
}
var ZodISOTime = /* @__PURE__ */ $constructor("ZodISOTime", (inst, def) => {
  $ZodISOTime.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function time2(params) {
  return _isoTime(ZodISOTime, params);
}
var ZodISODuration = /* @__PURE__ */ $constructor("ZodISODuration", (inst, def) => {
  $ZodISODuration.init(inst, def);
  ZodStringFormat.init(inst, def);
});
function duration2(params) {
  return _isoDuration(ZodISODuration, params);
}

// ../node_modules/zod/v4/classic/errors.js
var initializer2 = (inst, issues) => {
  $ZodError.init(inst, issues);
  inst.name = "ZodError";
  Object.defineProperties(inst, {
    format: {
      value: (mapper) => formatError(inst, mapper)
    },
    flatten: {
      value: (mapper) => flattenError(inst, mapper)
    },
    addIssue: {
      value: (issue) => {
        inst.issues.push(issue);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
    },
    addIssues: {
      value: (issues) => {
        inst.issues.push(...issues);
        inst.message = JSON.stringify(inst.issues, jsonStringifyReplacer, 2);
      }
    },
    isEmpty: {
      get() {
        return inst.issues.length === 0;
      }
    }
  });
};
var ZodRealError = /* @__PURE__ */ $constructor("ZodError", initializer2, {
  Parent: Error
});

// ../node_modules/zod/v4/classic/parse.js
var parse3 = /* @__PURE__ */ _parse(ZodRealError);
var parseAsync2 = /* @__PURE__ */ _parseAsync(ZodRealError);
var safeParse2 = /* @__PURE__ */ _safeParse(ZodRealError);
var safeParseAsync2 = /* @__PURE__ */ _safeParseAsync(ZodRealError);
var encode = /* @__PURE__ */ _encode(ZodRealError);
var decode = /* @__PURE__ */ _decode(ZodRealError);
var encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
var decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
var safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
var safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
var safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
var safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);

// ../node_modules/zod/v4/classic/schemas.js
var _installedGroups = /* @__PURE__ */ new WeakMap;
function _installLazyMethods(inst, group, methods) {
  const proto = Object.getPrototypeOf(inst);
  let installed = _installedGroups.get(proto);
  if (!installed) {
    installed = new Set;
    _installedGroups.set(proto, installed);
  }
  if (installed.has(group))
    return;
  installed.add(group);
  for (const key in methods) {
    const fn = methods[key];
    Object.defineProperty(proto, key, {
      configurable: true,
      enumerable: false,
      get() {
        const bound = fn.bind(this);
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: bound
        });
        return bound;
      },
      set(v) {
        Object.defineProperty(this, key, {
          configurable: true,
          writable: true,
          enumerable: true,
          value: v
        });
      }
    });
  }
}
var ZodType = /* @__PURE__ */ $constructor("ZodType", (inst, def) => {
  $ZodType.init(inst, def);
  Object.assign(inst["~standard"], {
    jsonSchema: {
      input: createStandardJSONSchemaMethod(inst, "input"),
      output: createStandardJSONSchemaMethod(inst, "output")
    }
  });
  inst.toJSONSchema = createToJSONSchemaMethod(inst, {});
  inst.def = def;
  inst.type = def.type;
  Object.defineProperty(inst, "_def", { value: def });
  inst.parse = (data, params) => parse3(inst, data, params, { callee: inst.parse });
  inst.safeParse = (data, params) => safeParse2(inst, data, params);
  inst.parseAsync = async (data, params) => parseAsync2(inst, data, params, { callee: inst.parseAsync });
  inst.safeParseAsync = async (data, params) => safeParseAsync2(inst, data, params);
  inst.spa = inst.safeParseAsync;
  inst.encode = (data, params) => encode(inst, data, params);
  inst.decode = (data, params) => decode(inst, data, params);
  inst.encodeAsync = async (data, params) => encodeAsync(inst, data, params);
  inst.decodeAsync = async (data, params) => decodeAsync(inst, data, params);
  inst.safeEncode = (data, params) => safeEncode(inst, data, params);
  inst.safeDecode = (data, params) => safeDecode(inst, data, params);
  inst.safeEncodeAsync = async (data, params) => safeEncodeAsync(inst, data, params);
  inst.safeDecodeAsync = async (data, params) => safeDecodeAsync(inst, data, params);
  _installLazyMethods(inst, "ZodType", {
    check(...chks) {
      const def = this.def;
      return this.clone(mergeDefs(def, {
        checks: [
          ...def.checks ?? [],
          ...chks.map((ch) => typeof ch === "function" ? { _zod: { check: ch, def: { check: "custom" }, onattach: [] } } : ch)
        ]
      }), { parent: true });
    },
    with(...chks) {
      return this.check(...chks);
    },
    clone(def, params) {
      return clone(this, def, params);
    },
    brand() {
      return this;
    },
    register(reg, meta) {
      reg.add(this, meta);
      return this;
    },
    refine(check, params) {
      return this.check(refine(check, params));
    },
    superRefine(refinement, params) {
      return this.check(superRefine(refinement, params));
    },
    overwrite(fn) {
      return this.check(_overwrite(fn));
    },
    optional() {
      return optional(this);
    },
    exactOptional() {
      return exactOptional(this);
    },
    nullable() {
      return nullable(this);
    },
    nullish() {
      return optional(nullable(this));
    },
    nonoptional(params) {
      return nonoptional(this, params);
    },
    array() {
      return array(this);
    },
    or(arg) {
      return union([this, arg]);
    },
    and(arg) {
      return intersection(this, arg);
    },
    transform(tx) {
      return pipe(this, transform(tx));
    },
    default(d) {
      return _default(this, d);
    },
    prefault(d) {
      return prefault(this, d);
    },
    catch(params) {
      return _catch(this, params);
    },
    pipe(target) {
      return pipe(this, target);
    },
    readonly() {
      return readonly(this);
    },
    describe(description) {
      const cl = this.clone();
      globalRegistry.add(cl, { description });
      return cl;
    },
    meta(...args) {
      if (args.length === 0)
        return globalRegistry.get(this);
      const cl = this.clone();
      globalRegistry.add(cl, args[0]);
      return cl;
    },
    isOptional() {
      return this.safeParse(undefined).success;
    },
    isNullable() {
      return this.safeParse(null).success;
    },
    apply(fn) {
      return fn(this);
    }
  });
  Object.defineProperty(inst, "description", {
    get() {
      return globalRegistry.get(inst)?.description;
    },
    configurable: true
  });
  return inst;
});
var _ZodString = /* @__PURE__ */ $constructor("_ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
  const bag = inst._zod.bag;
  inst.format = bag.format ?? null;
  inst.minLength = bag.minimum ?? null;
  inst.maxLength = bag.maximum ?? null;
  _installLazyMethods(inst, "_ZodString", {
    regex(...args) {
      return this.check(_regex(...args));
    },
    includes(...args) {
      return this.check(_includes(...args));
    },
    startsWith(...args) {
      return this.check(_startsWith(...args));
    },
    endsWith(...args) {
      return this.check(_endsWith(...args));
    },
    min(...args) {
      return this.check(_minLength(...args));
    },
    max(...args) {
      return this.check(_maxLength(...args));
    },
    length(...args) {
      return this.check(_length(...args));
    },
    nonempty(...args) {
      return this.check(_minLength(1, ...args));
    },
    lowercase(params) {
      return this.check(_lowercase(params));
    },
    uppercase(params) {
      return this.check(_uppercase(params));
    },
    trim() {
      return this.check(_trim());
    },
    normalize(...args) {
      return this.check(_normalize(...args));
    },
    toLowerCase() {
      return this.check(_toLowerCase());
    },
    toUpperCase() {
      return this.check(_toUpperCase());
    },
    slugify() {
      return this.check(_slugify());
    }
  });
});
var ZodString = /* @__PURE__ */ $constructor("ZodString", (inst, def) => {
  $ZodString.init(inst, def);
  _ZodString.init(inst, def);
  inst.email = (params) => inst.check(_email(ZodEmail, params));
  inst.url = (params) => inst.check(_url(ZodURL, params));
  inst.jwt = (params) => inst.check(_jwt(ZodJWT, params));
  inst.emoji = (params) => inst.check(_emoji2(ZodEmoji, params));
  inst.guid = (params) => inst.check(_guid(ZodGUID, params));
  inst.uuid = (params) => inst.check(_uuid(ZodUUID, params));
  inst.uuidv4 = (params) => inst.check(_uuidv4(ZodUUID, params));
  inst.uuidv6 = (params) => inst.check(_uuidv6(ZodUUID, params));
  inst.uuidv7 = (params) => inst.check(_uuidv7(ZodUUID, params));
  inst.nanoid = (params) => inst.check(_nanoid(ZodNanoID, params));
  inst.guid = (params) => inst.check(_guid(ZodGUID, params));
  inst.cuid = (params) => inst.check(_cuid(ZodCUID, params));
  inst.cuid2 = (params) => inst.check(_cuid2(ZodCUID2, params));
  inst.ulid = (params) => inst.check(_ulid(ZodULID, params));
  inst.base64 = (params) => inst.check(_base64(ZodBase64, params));
  inst.base64url = (params) => inst.check(_base64url(ZodBase64URL, params));
  inst.xid = (params) => inst.check(_xid(ZodXID, params));
  inst.ksuid = (params) => inst.check(_ksuid(ZodKSUID, params));
  inst.ipv4 = (params) => inst.check(_ipv4(ZodIPv4, params));
  inst.ipv6 = (params) => inst.check(_ipv6(ZodIPv6, params));
  inst.cidrv4 = (params) => inst.check(_cidrv4(ZodCIDRv4, params));
  inst.cidrv6 = (params) => inst.check(_cidrv6(ZodCIDRv6, params));
  inst.e164 = (params) => inst.check(_e164(ZodE164, params));
  inst.datetime = (params) => inst.check(datetime2(params));
  inst.date = (params) => inst.check(date2(params));
  inst.time = (params) => inst.check(time2(params));
  inst.duration = (params) => inst.check(duration2(params));
});
function string2(params) {
  return _string(ZodString, params);
}
var ZodStringFormat = /* @__PURE__ */ $constructor("ZodStringFormat", (inst, def) => {
  $ZodStringFormat.init(inst, def);
  _ZodString.init(inst, def);
});
var ZodEmail = /* @__PURE__ */ $constructor("ZodEmail", (inst, def) => {
  $ZodEmail.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodGUID = /* @__PURE__ */ $constructor("ZodGUID", (inst, def) => {
  $ZodGUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodUUID = /* @__PURE__ */ $constructor("ZodUUID", (inst, def) => {
  $ZodUUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodURL = /* @__PURE__ */ $constructor("ZodURL", (inst, def) => {
  $ZodURL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodEmoji = /* @__PURE__ */ $constructor("ZodEmoji", (inst, def) => {
  $ZodEmoji.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNanoID = /* @__PURE__ */ $constructor("ZodNanoID", (inst, def) => {
  $ZodNanoID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID = /* @__PURE__ */ $constructor("ZodCUID", (inst, def) => {
  $ZodCUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCUID2 = /* @__PURE__ */ $constructor("ZodCUID2", (inst, def) => {
  $ZodCUID2.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodULID = /* @__PURE__ */ $constructor("ZodULID", (inst, def) => {
  $ZodULID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodXID = /* @__PURE__ */ $constructor("ZodXID", (inst, def) => {
  $ZodXID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodKSUID = /* @__PURE__ */ $constructor("ZodKSUID", (inst, def) => {
  $ZodKSUID.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv4 = /* @__PURE__ */ $constructor("ZodIPv4", (inst, def) => {
  $ZodIPv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodIPv6 = /* @__PURE__ */ $constructor("ZodIPv6", (inst, def) => {
  $ZodIPv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv4 = /* @__PURE__ */ $constructor("ZodCIDRv4", (inst, def) => {
  $ZodCIDRv4.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodCIDRv6 = /* @__PURE__ */ $constructor("ZodCIDRv6", (inst, def) => {
  $ZodCIDRv6.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodBase64 = /* @__PURE__ */ $constructor("ZodBase64", (inst, def) => {
  $ZodBase64.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodBase64URL = /* @__PURE__ */ $constructor("ZodBase64URL", (inst, def) => {
  $ZodBase64URL.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodE164 = /* @__PURE__ */ $constructor("ZodE164", (inst, def) => {
  $ZodE164.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodJWT = /* @__PURE__ */ $constructor("ZodJWT", (inst, def) => {
  $ZodJWT.init(inst, def);
  ZodStringFormat.init(inst, def);
});
var ZodNumber = /* @__PURE__ */ $constructor("ZodNumber", (inst, def) => {
  $ZodNumber.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
  _installLazyMethods(inst, "ZodNumber", {
    gt(value, params) {
      return this.check(_gt(value, params));
    },
    gte(value, params) {
      return this.check(_gte(value, params));
    },
    min(value, params) {
      return this.check(_gte(value, params));
    },
    lt(value, params) {
      return this.check(_lt(value, params));
    },
    lte(value, params) {
      return this.check(_lte(value, params));
    },
    max(value, params) {
      return this.check(_lte(value, params));
    },
    int(params) {
      return this.check(int(params));
    },
    safe(params) {
      return this.check(int(params));
    },
    positive(params) {
      return this.check(_gt(0, params));
    },
    nonnegative(params) {
      return this.check(_gte(0, params));
    },
    negative(params) {
      return this.check(_lt(0, params));
    },
    nonpositive(params) {
      return this.check(_lte(0, params));
    },
    multipleOf(value, params) {
      return this.check(_multipleOf(value, params));
    },
    step(value, params) {
      return this.check(_multipleOf(value, params));
    },
    finite() {
      return this;
    }
  });
  const bag = inst._zod.bag;
  inst.minValue = Math.max(bag.minimum ?? Number.NEGATIVE_INFINITY, bag.exclusiveMinimum ?? Number.NEGATIVE_INFINITY) ?? null;
  inst.maxValue = Math.min(bag.maximum ?? Number.POSITIVE_INFINITY, bag.exclusiveMaximum ?? Number.POSITIVE_INFINITY) ?? null;
  inst.isInt = (bag.format ?? "").includes("int") || Number.isSafeInteger(bag.multipleOf ?? 0.5);
  inst.isFinite = true;
  inst.format = bag.format ?? null;
});
function number2(params) {
  return _number(ZodNumber, params);
}
var ZodNumberFormat = /* @__PURE__ */ $constructor("ZodNumberFormat", (inst, def) => {
  $ZodNumberFormat.init(inst, def);
  ZodNumber.init(inst, def);
});
function int(params) {
  return _int(ZodNumberFormat, params);
}
var ZodBoolean = /* @__PURE__ */ $constructor("ZodBoolean", (inst, def) => {
  $ZodBoolean.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean2(params) {
  return _boolean(ZodBoolean, params);
}
var ZodNull = /* @__PURE__ */ $constructor("ZodNull", (inst, def) => {
  $ZodNull.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nullProcessor(inst, ctx, json, params);
});
function _null3(params) {
  return _null2(ZodNull, params);
}
var ZodUnknown = /* @__PURE__ */ $constructor("ZodUnknown", (inst, def) => {
  $ZodUnknown.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unknownProcessor(inst, ctx, json, params);
});
function unknown() {
  return _unknown(ZodUnknown);
}
var ZodNever = /* @__PURE__ */ $constructor("ZodNever", (inst, def) => {
  $ZodNever.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
  return _never(ZodNever, params);
}
var ZodArray = /* @__PURE__ */ $constructor("ZodArray", (inst, def) => {
  $ZodArray.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
  inst.element = def.element;
  _installLazyMethods(inst, "ZodArray", {
    min(n, params) {
      return this.check(_minLength(n, params));
    },
    nonempty(params) {
      return this.check(_minLength(1, params));
    },
    max(n, params) {
      return this.check(_maxLength(n, params));
    },
    length(n, params) {
      return this.check(_length(n, params));
    },
    unwrap() {
      return this.element;
    }
  });
});
function array(element, params) {
  return _array(ZodArray, element, params);
}
var ZodObject = /* @__PURE__ */ $constructor("ZodObject", (inst, def) => {
  $ZodObjectJIT.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
  defineLazy(inst, "shape", () => {
    return def.shape;
  });
  _installLazyMethods(inst, "ZodObject", {
    keyof() {
      return _enum(Object.keys(this._zod.def.shape));
    },
    catchall(catchall) {
      return this.clone({ ...this._zod.def, catchall });
    },
    passthrough() {
      return this.clone({ ...this._zod.def, catchall: unknown() });
    },
    loose() {
      return this.clone({ ...this._zod.def, catchall: unknown() });
    },
    strict() {
      return this.clone({ ...this._zod.def, catchall: never() });
    },
    strip() {
      return this.clone({ ...this._zod.def, catchall: undefined });
    },
    extend(incoming) {
      return extend(this, incoming);
    },
    safeExtend(incoming) {
      return safeExtend(this, incoming);
    },
    merge(other) {
      return merge(this, other);
    },
    pick(mask) {
      return pick(this, mask);
    },
    omit(mask) {
      return omit(this, mask);
    },
    partial(...args) {
      return partial(ZodOptional, this, args[0]);
    },
    required(...args) {
      return required(ZodNonOptional, this, args[0]);
    }
  });
});
function object(shape, params) {
  const def = {
    type: "object",
    shape: shape ?? {},
    ...normalizeParams(params)
  };
  return new ZodObject(def);
}
var ZodUnion = /* @__PURE__ */ $constructor("ZodUnion", (inst, def) => {
  $ZodUnion.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
  inst.options = def.options;
});
function union(options, params) {
  return new ZodUnion({
    type: "union",
    options,
    ...normalizeParams(params)
  });
}
var ZodIntersection = /* @__PURE__ */ $constructor("ZodIntersection", (inst, def) => {
  $ZodIntersection.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
  return new ZodIntersection({
    type: "intersection",
    left,
    right
  });
}
var ZodRecord = /* @__PURE__ */ $constructor("ZodRecord", (inst, def) => {
  $ZodRecord.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => recordProcessor(inst, ctx, json, params);
  inst.keyType = def.keyType;
  inst.valueType = def.valueType;
});
function record(keyType, valueType, params) {
  if (!valueType || !valueType._zod) {
    return new ZodRecord({
      type: "record",
      keyType: string2(),
      valueType: keyType,
      ...normalizeParams(valueType)
    });
  }
  return new ZodRecord({
    type: "record",
    keyType,
    valueType,
    ...normalizeParams(params)
  });
}
var ZodEnum = /* @__PURE__ */ $constructor("ZodEnum", (inst, def) => {
  $ZodEnum.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
  inst.enum = def.entries;
  inst.options = Object.values(def.entries);
  const keys = new Set(Object.keys(def.entries));
  inst.extract = (values, params) => {
    const newEntries = {};
    for (const value of values) {
      if (keys.has(value)) {
        newEntries[value] = def.entries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
  inst.exclude = (values, params) => {
    const newEntries = { ...def.entries };
    for (const value of values) {
      if (keys.has(value)) {
        delete newEntries[value];
      } else
        throw new Error(`Key ${value} not found in enum`);
    }
    return new ZodEnum({
      ...def,
      checks: [],
      ...normalizeParams(params),
      entries: newEntries
    });
  };
});
function _enum(values, params) {
  const entries = Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values;
  return new ZodEnum({
    type: "enum",
    entries,
    ...normalizeParams(params)
  });
}
var ZodLiteral = /* @__PURE__ */ $constructor("ZodLiteral", (inst, def) => {
  $ZodLiteral.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => literalProcessor(inst, ctx, json, params);
  inst.values = new Set(def.values);
  Object.defineProperty(inst, "value", {
    get() {
      if (def.values.length > 1) {
        throw new Error("This schema contains multiple valid literal values. Use `.values` instead.");
      }
      return def.values[0];
    }
  });
});
function literal(value, params) {
  return new ZodLiteral({
    type: "literal",
    values: Array.isArray(value) ? value : [value],
    ...normalizeParams(params)
  });
}
var ZodTransform = /* @__PURE__ */ $constructor("ZodTransform", (inst, def) => {
  $ZodTransform.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
  inst._zod.parse = (payload, _ctx) => {
    if (_ctx.direction === "backward") {
      throw new $ZodEncodeError(inst.constructor.name);
    }
    payload.addIssue = (issue2) => {
      if (typeof issue2 === "string") {
        payload.issues.push(issue(issue2, payload.value, def));
      } else {
        const _issue = issue2;
        if (_issue.fatal)
          _issue.continue = false;
        _issue.code ?? (_issue.code = "custom");
        _issue.input ?? (_issue.input = payload.value);
        _issue.inst ?? (_issue.inst = inst);
        payload.issues.push(issue(_issue));
      }
    };
    const output = def.transform(payload.value, payload);
    if (output instanceof Promise) {
      return output.then((output) => {
        payload.value = output;
        payload.fallback = true;
        return payload;
      });
    }
    payload.value = output;
    payload.fallback = true;
    return payload;
  };
});
function transform(fn) {
  return new ZodTransform({
    type: "transform",
    transform: fn
  });
}
var ZodOptional = /* @__PURE__ */ $constructor("ZodOptional", (inst, def) => {
  $ZodOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
  return new ZodOptional({
    type: "optional",
    innerType
  });
}
var ZodExactOptional = /* @__PURE__ */ $constructor("ZodExactOptional", (inst, def) => {
  $ZodExactOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
  return new ZodExactOptional({
    type: "optional",
    innerType
  });
}
var ZodNullable = /* @__PURE__ */ $constructor("ZodNullable", (inst, def) => {
  $ZodNullable.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
  return new ZodNullable({
    type: "nullable",
    innerType
  });
}
var ZodDefault = /* @__PURE__ */ $constructor("ZodDefault", (inst, def) => {
  $ZodDefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
  return new ZodDefault({
    type: "default",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodPrefault = /* @__PURE__ */ $constructor("ZodPrefault", (inst, def) => {
  $ZodPrefault.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
  return new ZodPrefault({
    type: "prefault",
    innerType,
    get defaultValue() {
      return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
    }
  });
}
var ZodNonOptional = /* @__PURE__ */ $constructor("ZodNonOptional", (inst, def) => {
  $ZodNonOptional.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
  return new ZodNonOptional({
    type: "nonoptional",
    innerType,
    ...normalizeParams(params)
  });
}
var ZodCatch = /* @__PURE__ */ $constructor("ZodCatch", (inst, def) => {
  $ZodCatch.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
  inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
  return new ZodCatch({
    type: "catch",
    innerType,
    catchValue: typeof catchValue === "function" ? catchValue : () => catchValue
  });
}
var ZodPipe = /* @__PURE__ */ $constructor("ZodPipe", (inst, def) => {
  $ZodPipe.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
  inst.in = def.in;
  inst.out = def.out;
});
function pipe(in_, out) {
  return new ZodPipe({
    type: "pipe",
    in: in_,
    out
  });
}
var ZodReadonly = /* @__PURE__ */ $constructor("ZodReadonly", (inst, def) => {
  $ZodReadonly.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
  return new ZodReadonly({
    type: "readonly",
    innerType
  });
}
var ZodLazy = /* @__PURE__ */ $constructor("ZodLazy", (inst, def) => {
  $ZodLazy.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => lazyProcessor(inst, ctx, json, params);
  inst.unwrap = () => inst._zod.def.getter();
});
function lazy(getter) {
  return new ZodLazy({
    type: "lazy",
    getter
  });
}
var ZodCustom = /* @__PURE__ */ $constructor("ZodCustom", (inst, def) => {
  $ZodCustom.init(inst, def);
  ZodType.init(inst, def);
  inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function refine(fn, _params = {}) {
  return _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
  return _superRefine(fn, params);
}
function json(params) {
  const jsonSchema = lazy(() => {
    return union([string2(params), number2(), boolean2(), _null3(), array(jsonSchema), record(string2(), jsonSchema)]);
  });
  return jsonSchema;
}
// ../node_modules/@hatch/space-sdk/dist/server-contract.js
var ACTION_BRAND = "@hatch/space-sdk/action/v1";
var LEGACY_ACTION_BRAND = Symbol.for("@hatch/space-sdk/action");
function createDefineAction() {
  return function defineAction(spec) {
    return {
      __brand: ACTION_BRAND,
      request: spec.request,
      response: spec.response,
      ...spec.description !== undefined ? { description: spec.description } : {},
      ...spec.privileged !== undefined ? { privileged: spec.privileged } : {},
      handler: spec.handler
    };
  };
}
// ../node_modules/drizzle-orm/entity.js
var entityKind = Symbol.for("drizzle:entityKind");
var hasOwnEntityKind = Symbol.for("drizzle:hasOwnEntityKind");
function is(value, type) {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (value instanceof type) {
    return true;
  }
  if (!Object.prototype.hasOwnProperty.call(type, entityKind)) {
    throw new Error(`Class "${type.name ?? "<unknown>"}" doesn't look like a Drizzle entity. If this is incorrect and the class is provided by Drizzle, please report this as a bug.`);
  }
  let cls = Object.getPrototypeOf(value).constructor;
  if (cls) {
    while (cls) {
      if (entityKind in cls && cls[entityKind] === type[entityKind]) {
        return true;
      }
      cls = Object.getPrototypeOf(cls);
    }
  }
  return false;
}

// ../node_modules/drizzle-orm/column.js
class Column {
  constructor(table, config) {
    this.table = table;
    this.config = config;
    this.name = config.name;
    this.keyAsName = config.keyAsName;
    this.notNull = config.notNull;
    this.default = config.default;
    this.defaultFn = config.defaultFn;
    this.onUpdateFn = config.onUpdateFn;
    this.hasDefault = config.hasDefault;
    this.primary = config.primaryKey;
    this.isUnique = config.isUnique;
    this.uniqueName = config.uniqueName;
    this.uniqueType = config.uniqueType;
    this.dataType = config.dataType;
    this.columnType = config.columnType;
    this.generated = config.generated;
    this.generatedIdentity = config.generatedIdentity;
  }
  static [entityKind] = "Column";
  name;
  keyAsName;
  primary;
  notNull;
  default;
  defaultFn;
  onUpdateFn;
  hasDefault;
  isUnique;
  uniqueName;
  uniqueType;
  dataType;
  columnType;
  enumValues = undefined;
  generated = undefined;
  generatedIdentity = undefined;
  config;
  mapFromDriverValue(value) {
    return value;
  }
  mapToDriverValue(value) {
    return value;
  }
  shouldDisableInsert() {
    return this.config.generated !== undefined && this.config.generated.type !== "byDefault";
  }
}

// ../node_modules/drizzle-orm/column-builder.js
class ColumnBuilder {
  static [entityKind] = "ColumnBuilder";
  config;
  constructor(name, dataType, columnType) {
    this.config = {
      name,
      keyAsName: name === "",
      notNull: false,
      default: undefined,
      hasDefault: false,
      primaryKey: false,
      isUnique: false,
      uniqueName: undefined,
      uniqueType: undefined,
      dataType,
      columnType,
      generated: undefined
    };
  }
  $type() {
    return this;
  }
  notNull() {
    this.config.notNull = true;
    return this;
  }
  default(value) {
    this.config.default = value;
    this.config.hasDefault = true;
    return this;
  }
  $defaultFn(fn) {
    this.config.defaultFn = fn;
    this.config.hasDefault = true;
    return this;
  }
  $default = this.$defaultFn;
  $onUpdateFn(fn) {
    this.config.onUpdateFn = fn;
    this.config.hasDefault = true;
    return this;
  }
  $onUpdate = this.$onUpdateFn;
  primaryKey() {
    this.config.primaryKey = true;
    this.config.notNull = true;
    return this;
  }
  setName(name) {
    if (this.config.name !== "")
      return;
    this.config.name = name;
  }
}

// ../node_modules/drizzle-orm/table.utils.js
var TableName = Symbol.for("drizzle:Name");

// ../node_modules/drizzle-orm/tracing-utils.js
function iife(fn, ...args) {
  return fn(...args);
}

// ../node_modules/drizzle-orm/pg-core/columns/enum.js
var isPgEnumSym = Symbol.for("drizzle:isPgEnum");
function isPgEnum(obj) {
  return !!obj && typeof obj === "function" && isPgEnumSym in obj && obj[isPgEnumSym] === true;
}

// ../node_modules/drizzle-orm/subquery.js
class Subquery {
  static [entityKind] = "Subquery";
  constructor(sql, fields, alias, isWith = false, usedTables = []) {
    this._ = {
      brand: "Subquery",
      sql,
      selectedFields: fields,
      alias,
      isWith,
      usedTables
    };
  }
}

// ../node_modules/drizzle-orm/version.js
var version2 = "0.45.2";

// ../node_modules/drizzle-orm/tracing.js
var otel;
var rawTracer;
var tracer = {
  startActiveSpan(name, fn) {
    if (!otel) {
      return fn();
    }
    if (!rawTracer) {
      rawTracer = otel.trace.getTracer("drizzle-orm", version2);
    }
    return iife((otel2, rawTracer2) => rawTracer2.startActiveSpan(name, (span) => {
      try {
        return fn(span);
      } catch (e) {
        span.setStatus({
          code: otel2.SpanStatusCode.ERROR,
          message: e instanceof Error ? e.message : "Unknown error"
        });
        throw e;
      } finally {
        span.end();
      }
    }), otel, rawTracer);
  }
};

// ../node_modules/drizzle-orm/view-common.js
var ViewBaseConfig = Symbol.for("drizzle:ViewBaseConfig");

// ../node_modules/drizzle-orm/table.js
var Schema = Symbol.for("drizzle:Schema");
var Columns = Symbol.for("drizzle:Columns");
var ExtraConfigColumns = Symbol.for("drizzle:ExtraConfigColumns");
var OriginalName = Symbol.for("drizzle:OriginalName");
var BaseName = Symbol.for("drizzle:BaseName");
var IsAlias = Symbol.for("drizzle:IsAlias");
var ExtraConfigBuilder = Symbol.for("drizzle:ExtraConfigBuilder");
var IsDrizzleTable = Symbol.for("drizzle:IsDrizzleTable");

class Table {
  static [entityKind] = "Table";
  static Symbol = {
    Name: TableName,
    Schema,
    OriginalName,
    Columns,
    ExtraConfigColumns,
    BaseName,
    IsAlias,
    ExtraConfigBuilder
  };
  [TableName];
  [OriginalName];
  [Schema];
  [Columns];
  [ExtraConfigColumns];
  [BaseName];
  [IsAlias] = false;
  [IsDrizzleTable] = true;
  [ExtraConfigBuilder] = undefined;
  constructor(name, schema, baseName) {
    this[TableName] = this[OriginalName] = name;
    this[Schema] = schema;
    this[BaseName] = baseName;
  }
}

// ../node_modules/drizzle-orm/sql/sql.js
function isSQLWrapper(value) {
  return value !== null && value !== undefined && typeof value.getSQL === "function";
}
function mergeQueries(queries) {
  const result = { sql: "", params: [] };
  for (const query of queries) {
    result.sql += query.sql;
    result.params.push(...query.params);
    if (query.typings?.length) {
      if (!result.typings) {
        result.typings = [];
      }
      result.typings.push(...query.typings);
    }
  }
  return result;
}

class StringChunk {
  static [entityKind] = "StringChunk";
  value;
  constructor(value) {
    this.value = Array.isArray(value) ? value : [value];
  }
  getSQL() {
    return new SQL([this]);
  }
}

class SQL {
  constructor(queryChunks) {
    this.queryChunks = queryChunks;
    for (const chunk of queryChunks) {
      if (is(chunk, Table)) {
        const schemaName = chunk[Table.Symbol.Schema];
        this.usedTables.push(schemaName === undefined ? chunk[Table.Symbol.Name] : schemaName + "." + chunk[Table.Symbol.Name]);
      }
    }
  }
  static [entityKind] = "SQL";
  decoder = noopDecoder;
  shouldInlineParams = false;
  usedTables = [];
  append(query) {
    this.queryChunks.push(...query.queryChunks);
    return this;
  }
  toQuery(config) {
    return tracer.startActiveSpan("drizzle.buildSQL", (span) => {
      const query = this.buildQueryFromSourceParams(this.queryChunks, config);
      span?.setAttributes({
        "drizzle.query.text": query.sql,
        "drizzle.query.params": JSON.stringify(query.params)
      });
      return query;
    });
  }
  buildQueryFromSourceParams(chunks, _config) {
    const config = Object.assign({}, _config, {
      inlineParams: _config.inlineParams || this.shouldInlineParams,
      paramStartIndex: _config.paramStartIndex || { value: 0 }
    });
    const {
      casing,
      escapeName,
      escapeParam,
      prepareTyping,
      inlineParams,
      paramStartIndex
    } = config;
    return mergeQueries(chunks.map((chunk) => {
      if (is(chunk, StringChunk)) {
        return { sql: chunk.value.join(""), params: [] };
      }
      if (is(chunk, Name)) {
        return { sql: escapeName(chunk.value), params: [] };
      }
      if (chunk === undefined) {
        return { sql: "", params: [] };
      }
      if (Array.isArray(chunk)) {
        const result = [new StringChunk("(")];
        for (const [i, p] of chunk.entries()) {
          result.push(p);
          if (i < chunk.length - 1) {
            result.push(new StringChunk(", "));
          }
        }
        result.push(new StringChunk(")"));
        return this.buildQueryFromSourceParams(result, config);
      }
      if (is(chunk, SQL)) {
        return this.buildQueryFromSourceParams(chunk.queryChunks, {
          ...config,
          inlineParams: inlineParams || chunk.shouldInlineParams
        });
      }
      if (is(chunk, Table)) {
        const schemaName = chunk[Table.Symbol.Schema];
        const tableName = chunk[Table.Symbol.Name];
        return {
          sql: schemaName === undefined || chunk[IsAlias] ? escapeName(tableName) : escapeName(schemaName) + "." + escapeName(tableName),
          params: []
        };
      }
      if (is(chunk, Column)) {
        const columnName = casing.getColumnCasing(chunk);
        if (_config.invokeSource === "indexes") {
          return { sql: escapeName(columnName), params: [] };
        }
        const schemaName = chunk.table[Table.Symbol.Schema];
        return {
          sql: chunk.table[IsAlias] || schemaName === undefined ? escapeName(chunk.table[Table.Symbol.Name]) + "." + escapeName(columnName) : escapeName(schemaName) + "." + escapeName(chunk.table[Table.Symbol.Name]) + "." + escapeName(columnName),
          params: []
        };
      }
      if (is(chunk, View)) {
        const schemaName = chunk[ViewBaseConfig].schema;
        const viewName = chunk[ViewBaseConfig].name;
        return {
          sql: schemaName === undefined || chunk[ViewBaseConfig].isAlias ? escapeName(viewName) : escapeName(schemaName) + "." + escapeName(viewName),
          params: []
        };
      }
      if (is(chunk, Param)) {
        if (is(chunk.value, Placeholder)) {
          return { sql: escapeParam(paramStartIndex.value++, chunk), params: [chunk], typings: ["none"] };
        }
        const mappedValue = chunk.value === null ? null : chunk.encoder.mapToDriverValue(chunk.value);
        if (is(mappedValue, SQL)) {
          return this.buildQueryFromSourceParams([mappedValue], config);
        }
        if (inlineParams) {
          return { sql: this.mapInlineParam(mappedValue, config), params: [] };
        }
        let typings = ["none"];
        if (prepareTyping) {
          typings = [prepareTyping(chunk.encoder)];
        }
        return { sql: escapeParam(paramStartIndex.value++, mappedValue), params: [mappedValue], typings };
      }
      if (is(chunk, Placeholder)) {
        return { sql: escapeParam(paramStartIndex.value++, chunk), params: [chunk], typings: ["none"] };
      }
      if (is(chunk, SQL.Aliased) && chunk.fieldAlias !== undefined) {
        return { sql: escapeName(chunk.fieldAlias), params: [] };
      }
      if (is(chunk, Subquery)) {
        if (chunk._.isWith) {
          return { sql: escapeName(chunk._.alias), params: [] };
        }
        return this.buildQueryFromSourceParams([
          new StringChunk("("),
          chunk._.sql,
          new StringChunk(") "),
          new Name(chunk._.alias)
        ], config);
      }
      if (isPgEnum(chunk)) {
        if (chunk.schema) {
          return { sql: escapeName(chunk.schema) + "." + escapeName(chunk.enumName), params: [] };
        }
        return { sql: escapeName(chunk.enumName), params: [] };
      }
      if (isSQLWrapper(chunk)) {
        if (chunk.shouldOmitSQLParens?.()) {
          return this.buildQueryFromSourceParams([chunk.getSQL()], config);
        }
        return this.buildQueryFromSourceParams([
          new StringChunk("("),
          chunk.getSQL(),
          new StringChunk(")")
        ], config);
      }
      if (inlineParams) {
        return { sql: this.mapInlineParam(chunk, config), params: [] };
      }
      return { sql: escapeParam(paramStartIndex.value++, chunk), params: [chunk], typings: ["none"] };
    }));
  }
  mapInlineParam(chunk, { escapeString }) {
    if (chunk === null) {
      return "null";
    }
    if (typeof chunk === "number" || typeof chunk === "boolean") {
      return chunk.toString();
    }
    if (typeof chunk === "string") {
      return escapeString(chunk);
    }
    if (typeof chunk === "object") {
      const mappedValueAsString = chunk.toString();
      if (mappedValueAsString === "[object Object]") {
        return escapeString(JSON.stringify(chunk));
      }
      return escapeString(mappedValueAsString);
    }
    throw new Error("Unexpected param value: " + chunk);
  }
  getSQL() {
    return this;
  }
  as(alias) {
    if (alias === undefined) {
      return this;
    }
    return new SQL.Aliased(this, alias);
  }
  mapWith(decoder) {
    this.decoder = typeof decoder === "function" ? { mapFromDriverValue: decoder } : decoder;
    return this;
  }
  inlineParams() {
    this.shouldInlineParams = true;
    return this;
  }
  if(condition) {
    return condition ? this : undefined;
  }
}

class Name {
  constructor(value) {
    this.value = value;
  }
  static [entityKind] = "Name";
  brand;
  getSQL() {
    return new SQL([this]);
  }
}
function isDriverValueEncoder(value) {
  return typeof value === "object" && value !== null && "mapToDriverValue" in value && typeof value.mapToDriverValue === "function";
}
var noopDecoder = {
  mapFromDriverValue: (value) => value
};
var noopEncoder = {
  mapToDriverValue: (value) => value
};
var noopMapper = {
  ...noopDecoder,
  ...noopEncoder
};

class Param {
  constructor(value, encoder = noopEncoder) {
    this.value = value;
    this.encoder = encoder;
  }
  static [entityKind] = "Param";
  brand;
  getSQL() {
    return new SQL([this]);
  }
}
function sql(strings, ...params) {
  const queryChunks = [];
  if (params.length > 0 || strings.length > 0 && strings[0] !== "") {
    queryChunks.push(new StringChunk(strings[0]));
  }
  for (const [paramIndex, param2] of params.entries()) {
    queryChunks.push(param2, new StringChunk(strings[paramIndex + 1]));
  }
  return new SQL(queryChunks);
}
((sql2) => {
  function empty() {
    return new SQL([]);
  }
  sql2.empty = empty;
  function fromList(list) {
    return new SQL(list);
  }
  sql2.fromList = fromList;
  function raw(str) {
    return new SQL([new StringChunk(str)]);
  }
  sql2.raw = raw;
  function join(chunks, separator) {
    const result = [];
    for (const [i, chunk] of chunks.entries()) {
      if (i > 0 && separator !== undefined) {
        result.push(separator);
      }
      result.push(chunk);
    }
    return new SQL(result);
  }
  sql2.join = join;
  function identifier(value) {
    return new Name(value);
  }
  sql2.identifier = identifier;
  function placeholder2(name2) {
    return new Placeholder(name2);
  }
  sql2.placeholder = placeholder2;
  function param2(value, encoder) {
    return new Param(value, encoder);
  }
  sql2.param = param2;
})(sql || (sql = {}));
((SQL2) => {

  class Aliased {
    constructor(sql2, fieldAlias) {
      this.sql = sql2;
      this.fieldAlias = fieldAlias;
    }
    static [entityKind] = "SQL.Aliased";
    isSelectionField = false;
    getSQL() {
      return this.sql;
    }
    clone() {
      return new Aliased(this.sql, this.fieldAlias);
    }
  }
  SQL2.Aliased = Aliased;
})(SQL || (SQL = {}));

class Placeholder {
  constructor(name2) {
    this.name = name2;
  }
  static [entityKind] = "Placeholder";
  getSQL() {
    return new SQL([this]);
  }
}
var IsDrizzleView = Symbol.for("drizzle:IsDrizzleView");

class View {
  static [entityKind] = "View";
  [ViewBaseConfig];
  [IsDrizzleView] = true;
  constructor({ name: name2, schema, selectedFields, query }) {
    this[ViewBaseConfig] = {
      name: name2,
      originalName: name2,
      schema,
      selectedFields,
      query,
      isExisting: !query,
      isAlias: false
    };
  }
  getSQL() {
    return new SQL([this]);
  }
}
Column.prototype.getSQL = function() {
  return new SQL([this]);
};
Table.prototype.getSQL = function() {
  return new SQL([this]);
};
Subquery.prototype.getSQL = function() {
  return new SQL([this]);
};

// ../node_modules/drizzle-orm/utils.js
function getColumnNameAndConfig(a, b) {
  return {
    name: typeof a === "string" && a.length > 0 ? a : "",
    config: typeof a === "object" ? a : b
  };
}
var textDecoder = typeof TextDecoder === "undefined" ? null : new TextDecoder;

// ../node_modules/drizzle-orm/sql/expressions/conditions.js
function bindIfParam(value, column) {
  if (isDriverValueEncoder(column) && !isSQLWrapper(value) && !is(value, Param) && !is(value, Placeholder) && !is(value, Column) && !is(value, Table) && !is(value, View)) {
    return new Param(value, column);
  }
  return value;
}
var eq = (left, right) => {
  return sql`${left} = ${bindIfParam(right, left)}`;
};
function and(...unfilteredConditions) {
  const conditions = unfilteredConditions.filter((c) => c !== undefined);
  if (conditions.length === 0) {
    return;
  }
  if (conditions.length === 1) {
    return new SQL(conditions);
  }
  return new SQL([
    new StringChunk("("),
    sql.join(conditions, new StringChunk(" and ")),
    new StringChunk(")")
  ]);
}
function or(...unfilteredConditions) {
  const conditions = unfilteredConditions.filter((c) => c !== undefined);
  if (conditions.length === 0) {
    return;
  }
  if (conditions.length === 1) {
    return new SQL(conditions);
  }
  return new SQL([
    new StringChunk("("),
    sql.join(conditions, new StringChunk(" or ")),
    new StringChunk(")")
  ]);
}
function inArray(column, values) {
  if (Array.isArray(values)) {
    if (values.length === 0) {
      return sql`false`;
    }
    return sql`${column} in ${values.map((v) => bindIfParam(v, column))}`;
  }
  return sql`${column} in ${bindIfParam(values, column)}`;
}

// ../node_modules/drizzle-orm/sql/expressions/select.js
function desc(column) {
  return sql`${column} desc`;
}

// ../node_modules/@hatch/space-sdk/dist/saved_product_lists.js
var SAVED_PRODUCT_LISTS_OWNER_ONLY_CODE = "saved_product_lists_owner_only";
var SAVED_PRODUCT_LISTS_UNAVAILABLE_BRAND = "@hatch/space-sdk/SavedProductListsUnavailableError/v1";

class SavedProductListsUnavailableError extends Error {
  __brand = SAVED_PRODUCT_LISTS_UNAVAILABLE_BRAND;
  code = SAVED_PRODUCT_LISTS_OWNER_ONLY_CODE;
  constructor(message = "Live saved products are available only to the Space owner", options) {
    super(message, options);
    this.name = "SavedProductListsUnavailableError";
  }
  static is(value) {
    if (value instanceof SavedProductListsUnavailableError)
      return true;
    return typeof value === "object" && value !== null && value.__brand === SAVED_PRODUCT_LISTS_UNAVAILABLE_BRAND;
  }
}
var CHECKED_FIELDS = ["name", "price", "sale_price", "currency"];
function sameSave(a, b) {
  return a.product.citation_id !== undefined && a.product.citation_id === b.product.citation_id && a.product.url === b.product.url && a.savedAt !== null && a.savedAt === b.savedAt;
}
function mergeSavedProductListsCache(previous, next) {
  if (!previous)
    return next;
  return {
    lists: next.lists.map((list) => {
      const earlier = previous.lists.find((candidate) => candidate.list === list.list);
      if (!earlier)
        return list;
      return {
        ...list,
        items: list.items.map((item) => {
          if (item.product.type !== "catalog" || item.price !== "saved" && item.price !== "refreshing") {
            return item;
          }
          const checked = earlier.items.find((candidate) => (candidate.price === "current" || candidate.price === "cached") && sameSave(candidate, item));
          if (!checked)
            return item;
          const product = { ...item.product };
          for (const field of CHECKED_FIELDS) {
            if (checked.product[field] === undefined)
              delete product[field];
            else
              product[field] = checked.product[field];
          }
          return { ...item, product, price: "cached" };
        })
      };
    })
  };
}

// ../node_modules/@hatch/space-sdk/dist/saved_products_action.js
var MAX_LISTS = 20;
var MAX_LIST_NAME_BYTES = 256;
var CACHE_TABLE = "hatch_saved_products";
var IMAGE_KEY = /^saved-products\/[0-9a-f]{64}\.img$/;
var IMAGE_CONTENT_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
var MAX_COMMIT_ATTEMPTS = 5;
var displayMessage = string2().refine((message) => message.trim().length > 0);
var savedProductsMessagesSchema = object({
  currentPrice: displayMessage,
  lastCheckedPrice: displayMessage,
  savedPrice: displayMessage,
  snapshotNotice: displayMessage,
  unavailableNotice: displayMessage,
  ownerSharedCopyNotice: displayMessage
});
var ENGLISH_MESSAGES = {
  currentPrice: "Current price",
  lastCheckedPrice: "Last checked price",
  savedPrice: "Saved price",
  snapshotNotice: "These are the saved products from the owner's last visit; prices may have changed since.",
  unavailableNotice: "Saved products aren't available in this copy.",
  ownerSharedCopyNotice: "This is your shared copy. Open the original Space in Muse to see live saved products."
};
var SAVED_PRODUCTS_REQUEST_SCHEMA = object({}).strict();
var PRODUCT_SCHEMA = object({
  type: _enum(["catalog", "marketplace", "browser"]),
  url: string2(),
  name: string2(),
  image_url: string2().nullable().optional(),
  citation_id: string2().optional(),
  product_id: string2().optional(),
  provider: string2().optional(),
  retailer_name: string2().optional(),
  brand: string2().optional(),
  price: string2().optional(),
  sale_price: string2().optional(),
  currency: string2().optional()
}).catchall(json());
var SAVED_PRODUCTS_RESPONSE_SCHEMA = object({
  lists: array(object({
    list: string2(),
    missing: boolean2(),
    items: array(object({
      product: PRODUCT_SCHEMA,
      image: string2().nullable(),
      priceLabel: string2().nullable()
    }))
  })),
  snapshotAt: string2().nullable(),
  notice: string2().nullable()
});
function savedProductsActionFor() {
  const defineAction = createDefineAction();
  return function savedProductsAction(options) {
    const configured = options?.messages;
    const messages = configured === "en" ? ENGLISH_MESSAGES : authoredMessages(configured);
    const selection = selectionOf(options);
    return defineAction({
      request: SAVED_PRODUCTS_REQUEST_SCHEMA,
      response: SAVED_PRODUCTS_RESPONSE_SCHEMA,
      description: "Returns the owner's saved product lists for this page: live for the owner, and the owner's last saved copy for anyone else.",
      handler: (ctx) => readSavedProducts(ctx, selection, messages)
    });
  };
}
function authoredMessages(configured) {
  const result = savedProductsMessagesSchema.safeParse(configured);
  if (!result.success) {
    throw new TypeError(`savedProductsAction requires messages: "en" for an English Space or all six display messages in the Space's language`);
  }
  return result.data;
}
function selectionOf(options) {
  if (options.lists === undefined)
    return { key: "declared", lists: [] };
  const lists = [...options.lists];
  if (lists.length === 0 || lists.length > MAX_LISTS) {
    throw new TypeError("savedProductsAction takes 1 to 20 list names");
  }
  const encoder = new TextEncoder;
  for (const name of lists) {
    if (typeof name !== "string" || name.length === 0 || encoder.encode(name).length > MAX_LIST_NAME_BYTES) {
      throw new TypeError("savedProductsAction takes list names of 1 to 256 UTF-8 bytes");
    }
  }
  if (new Set(lists).size !== lists.length) {
    throw new TypeError("savedProductsAction takes unique list names");
  }
  return { key: `lists:${JSON.stringify(lists)}`, lists };
}
async function readSavedProducts(ctx, selection, messages) {
  const startedMs = Date.now();
  let live;
  try {
    live = await ctx.tool.saved_product_lists(selection.lists);
  } catch (error) {
    if (!SavedProductListsUnavailableError.is(error))
      throw error;
    return savedCopy(ctx, selection, messages);
  }
  const lists = await commitLiveRead(ctx, selection, live, startedMs);
  return {
    lists: await publicLists(ctx, lists, { live: true, messages }),
    snapshotAt: null,
    notice: null
  };
}
async function savedCopy(ctx, selection, messages) {
  const ownerCopy = ctx.viewer?.source === "cloudflare" && ctx.viewer.isOwner === true;
  const unavailable = { lists: [], snapshotAt: null, notice: ownerCopy ? messages.ownerSharedCopyNotice : messages.unavailableNotice };
  const declared = ctx.savedProductLists;
  const names = selection.lists.length === 0 ? declared : selection.lists;
  if (declared === undefined || names === undefined || names.some((name) => !declared.includes(name))) {
    return unavailable;
  }
  const db = ctx.db();
  const row = await cacheTableExists(db) ? await readRow(db, selection) : null;
  if (row === null)
    return unavailable;
  const saved = new Map(row.lists.lists.map((list) => [list.list, list]));
  const lists = names.flatMap((name) => saved.get(name) ?? []);
  if (lists.length === 0)
    return unavailable;
  return {
    lists: await publicLists(ctx, { lists }, { live: false, messages }),
    snapshotAt: row.readAt,
    notice: ownerCopy ? messages.ownerSharedCopyNotice : messages.snapshotNotice
  };
}
async function commitLiveRead(ctx, selection, live, startedMs) {
  const db = ctx.db();
  await db.run(sql`CREATE TABLE IF NOT EXISTS hatch_saved_products (
      selection TEXT PRIMARY KEY NOT NULL,
      revision INTEGER NOT NULL,
      started_ms INTEGER NOT NULL,
      read_at TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      lists TEXT NOT NULL
    )`);
  const readAt = new Date().toISOString();
  const fresh = withoutPhotoUrls(live);
  for (let attempt = 0;attempt < MAX_COMMIT_ATTEMPTS; attempt += 1) {
    const row = await readRow(db, selection);
    if (row !== null && row.startedMs > startedMs)
      return row.lists;
    const merged = mergeSavedProductListsCache(row?.lists, fresh);
    const fingerprint = await fingerprintOf(merged);
    const body = JSON.stringify(merged);
    const committed = row === null ? await db.all(sql`INSERT INTO hatch_saved_products (selection, revision, started_ms, read_at, fingerprint, lists)
              VALUES (${selection.key}, 1, ${startedMs}, ${readAt}, ${fingerprint}, ${body})
              ON CONFLICT(selection) DO NOTHING RETURNING revision`) : await db.all(sql`UPDATE hatch_saved_products
              SET revision = revision + 1, started_ms = ${startedMs}, read_at = ${readAt},
                fingerprint = ${fingerprint}, lists = ${body}
              WHERE selection = ${selection.key} AND revision = ${row.revision} RETURNING revision`);
    if (committed.length === 0)
      continue;
    if (row?.fingerprint !== fingerprint)
      ctx.invalidateQueries();
    return merged;
  }
  throw new Error("the saved products cache kept changing during this read; try again");
}
async function cacheTableExists(db) {
  const rows = await db.all(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ${CACHE_TABLE}`);
  return rows.length > 0;
}
var STORED_ITEM = object({
  product: PRODUCT_SCHEMA,
  image: _null3(),
  imageKey: string2().regex(IMAGE_KEY).nullable(),
  imageVersion: string2().min(1).nullable(),
  savedAt: string2().nullable(),
  price: _enum(["current", "saved", "refreshing", "cached"])
});
var STORED_LISTS = object({
  lists: array(object({ list: string2(), missing: boolean2(), items: array(STORED_ITEM) }))
});
var STORED_ROW = object({
  revision: number2().int(),
  started_ms: number2().int(),
  read_at: string2(),
  fingerprint: string2(),
  lists: string2()
});
async function readRow(db, selection) {
  const rows = await db.all(sql`SELECT revision, started_ms, read_at, fingerprint, lists FROM hatch_saved_products
      WHERE selection = ${selection.key}`);
  if (rows.length === 0)
    return null;
  const row = STORED_ROW.safeParse(rows[0]);
  let lists;
  try {
    lists = row.success ? JSON.parse(row.data.lists) : undefined;
  } catch {
    lists = undefined;
  }
  const parsed = STORED_LISTS.safeParse(lists);
  if (!row.success || !parsed.success) {
    throw new Error("the saved products cache in this Space's database is unreadable");
  }
  return {
    revision: row.data.revision,
    startedMs: row.data.started_ms,
    readAt: row.data.read_at,
    fingerprint: row.data.fingerprint,
    lists: parsed.data
  };
}
function withoutPhotoUrls(lists) {
  return {
    lists: lists.lists.map((list) => ({
      ...list,
      items: list.items.map((item) => ({ ...item, image: null }))
    }))
  };
}
async function fingerprintOf(lists) {
  const shown = lists.lists.map((list) => ({
    list: list.list,
    missing: list.missing,
    items: list.items.map((item) => {
      const { image_url: _expiring, ...product } = item.product;
      return {
        product,
        imageKey: item.imageKey,
        imageVersion: item.imageVersion,
        savedAt: item.savedAt,
        price: item.price === "current" || item.price === "cached" ? "checked" : "saved"
      };
    })
  }));
  const bytes = new TextEncoder().encode(canonicalJson(shown));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function canonicalJson(value) {
  if (Array.isArray(value))
    return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value).filter(([, field]) => field !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return `{${entries.map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
async function publicLists(ctx, lists, { live, messages }) {
  const photos = new Map;
  const photo = (item) => {
    const { imageKey: key, imageVersion: version } = item;
    if (key === null || version === null)
      return Promise.resolve(null);
    const cacheKey = `${key}
${version}`;
    let url = photos.get(cacheKey);
    if (url === undefined) {
      url = live ? versionedUrl(ctx, key, version) : storedPhotoUrl(ctx, key);
      photos.set(cacheKey, url);
    }
    return url;
  };
  return Promise.all(lists.lists.map(async (list) => ({
    list: list.list,
    missing: list.missing,
    items: await Promise.all(list.items.map(async (item) => ({
      product: item.product,
      image: await photo(item),
      priceLabel: priceLabel(item, live, messages)
    })))
  })));
}
async function storedPhotoUrl(ctx, key) {
  const stored = await ctx.blobs.head(key);
  if (stored === null || stored.key !== key || !IMAGE_CONTENT_TYPES.has(stored.contentType) || stored.size <= 0 || stored.etag.length === 0) {
    return null;
  }
  return versionedUrl(ctx, key, stored.etag);
}
async function versionedUrl(ctx, key, version) {
  const url = await ctx.blobs.getUrl(key);
  const hash = url.indexOf("#");
  const [base, fragment] = hash === -1 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
  return `${base}${base.includes("?") ? "&" : "?"}v=${encodeURIComponent(version)}${fragment}`;
}
function priceLabel(item, live, messages) {
  const { price, sale_price: sale } = item.product;
  if (!price && !sale)
    return null;
  switch (item.price) {
    case "current":
      return live ? messages.currentPrice : messages.lastCheckedPrice;
    case "cached":
      return messages.lastCheckedPrice;
    case "saved":
    case "refreshing":
      return messages.savedPrice;
  }
}

// ../node_modules/@hatch/space-sdk/dist/index.js
var defineAction = createDefineAction();
var savedProductsAction = savedProductsActionFor();

// ../node_modules/drizzle-orm/sqlite-core/foreign-keys.js
class ForeignKeyBuilder {
  static [entityKind] = "SQLiteForeignKeyBuilder";
  reference;
  _onUpdate;
  _onDelete;
  constructor(config, actions) {
    this.reference = () => {
      const { name, columns, foreignColumns } = config();
      return { name, columns, foreignTable: foreignColumns[0].table, foreignColumns };
    };
    if (actions) {
      this._onUpdate = actions.onUpdate;
      this._onDelete = actions.onDelete;
    }
  }
  onUpdate(action) {
    this._onUpdate = action;
    return this;
  }
  onDelete(action) {
    this._onDelete = action;
    return this;
  }
  build(table) {
    return new ForeignKey(table, this);
  }
}

class ForeignKey {
  constructor(table, builder) {
    this.table = table;
    this.reference = builder.reference;
    this.onUpdate = builder._onUpdate;
    this.onDelete = builder._onDelete;
  }
  static [entityKind] = "SQLiteForeignKey";
  reference;
  onUpdate;
  onDelete;
  getName() {
    const { name, columns, foreignColumns } = this.reference();
    const columnNames = columns.map((column) => column.name);
    const foreignColumnNames = foreignColumns.map((column) => column.name);
    const chunks = [
      this.table[TableName],
      ...columnNames,
      foreignColumns[0].table[TableName],
      ...foreignColumnNames
    ];
    return name ?? `${chunks.join("_")}_fk`;
  }
}

// ../node_modules/drizzle-orm/sqlite-core/unique-constraint.js
function uniqueKeyName(table, columns) {
  return `${table[TableName]}_${columns.join("_")}_unique`;
}

// ../node_modules/drizzle-orm/sqlite-core/columns/common.js
class SQLiteColumnBuilder extends ColumnBuilder {
  static [entityKind] = "SQLiteColumnBuilder";
  foreignKeyConfigs = [];
  references(ref, actions = {}) {
    this.foreignKeyConfigs.push({ ref, actions });
    return this;
  }
  unique(name) {
    this.config.isUnique = true;
    this.config.uniqueName = name;
    return this;
  }
  generatedAlwaysAs(as, config) {
    this.config.generated = {
      as,
      type: "always",
      mode: config?.mode ?? "virtual"
    };
    return this;
  }
  buildForeignKeys(column, table) {
    return this.foreignKeyConfigs.map(({ ref, actions }) => {
      return ((ref2, actions2) => {
        const builder = new ForeignKeyBuilder(() => {
          const foreignColumn = ref2();
          return { columns: [column], foreignColumns: [foreignColumn] };
        });
        if (actions2.onUpdate) {
          builder.onUpdate(actions2.onUpdate);
        }
        if (actions2.onDelete) {
          builder.onDelete(actions2.onDelete);
        }
        return builder.build(table);
      })(ref, actions);
    });
  }
}

class SQLiteColumn extends Column {
  constructor(table, config) {
    if (!config.uniqueName) {
      config.uniqueName = uniqueKeyName(table, [config.name]);
    }
    super(table, config);
    this.table = table;
  }
  static [entityKind] = "SQLiteColumn";
}

// ../node_modules/drizzle-orm/sqlite-core/columns/blob.js
class SQLiteBigIntBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteBigIntBuilder";
  constructor(name) {
    super(name, "bigint", "SQLiteBigInt");
  }
  build(table) {
    return new SQLiteBigInt(table, this.config);
  }
}

class SQLiteBigInt extends SQLiteColumn {
  static [entityKind] = "SQLiteBigInt";
  getSQLType() {
    return "blob";
  }
  mapFromDriverValue(value) {
    if (typeof Buffer !== "undefined" && Buffer.from) {
      const buf = Buffer.isBuffer(value) ? value : value instanceof ArrayBuffer ? Buffer.from(value) : value.buffer ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(value);
      return BigInt(buf.toString("utf8"));
    }
    return BigInt(textDecoder.decode(value));
  }
  mapToDriverValue(value) {
    return Buffer.from(value.toString());
  }
}

class SQLiteBlobJsonBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteBlobJsonBuilder";
  constructor(name) {
    super(name, "json", "SQLiteBlobJson");
  }
  build(table) {
    return new SQLiteBlobJson(table, this.config);
  }
}

class SQLiteBlobJson extends SQLiteColumn {
  static [entityKind] = "SQLiteBlobJson";
  getSQLType() {
    return "blob";
  }
  mapFromDriverValue(value) {
    if (typeof Buffer !== "undefined" && Buffer.from) {
      const buf = Buffer.isBuffer(value) ? value : value instanceof ArrayBuffer ? Buffer.from(value) : value.buffer ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(value);
      return JSON.parse(buf.toString("utf8"));
    }
    return JSON.parse(textDecoder.decode(value));
  }
  mapToDriverValue(value) {
    return Buffer.from(JSON.stringify(value));
  }
}

class SQLiteBlobBufferBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteBlobBufferBuilder";
  constructor(name) {
    super(name, "buffer", "SQLiteBlobBuffer");
  }
  build(table) {
    return new SQLiteBlobBuffer(table, this.config);
  }
}

class SQLiteBlobBuffer extends SQLiteColumn {
  static [entityKind] = "SQLiteBlobBuffer";
  mapFromDriverValue(value) {
    if (Buffer.isBuffer(value)) {
      return value;
    }
    return Buffer.from(value);
  }
  getSQLType() {
    return "blob";
  }
}
function blob(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (config?.mode === "json") {
    return new SQLiteBlobJsonBuilder(name);
  }
  if (config?.mode === "bigint") {
    return new SQLiteBigIntBuilder(name);
  }
  return new SQLiteBlobBufferBuilder(name);
}

// ../node_modules/drizzle-orm/sqlite-core/columns/custom.js
class SQLiteCustomColumnBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteCustomColumnBuilder";
  constructor(name, fieldConfig, customTypeParams) {
    super(name, "custom", "SQLiteCustomColumn");
    this.config.fieldConfig = fieldConfig;
    this.config.customTypeParams = customTypeParams;
  }
  build(table) {
    return new SQLiteCustomColumn(table, this.config);
  }
}

class SQLiteCustomColumn extends SQLiteColumn {
  static [entityKind] = "SQLiteCustomColumn";
  sqlName;
  mapTo;
  mapFrom;
  constructor(table, config) {
    super(table, config);
    this.sqlName = config.customTypeParams.dataType(config.fieldConfig);
    this.mapTo = config.customTypeParams.toDriver;
    this.mapFrom = config.customTypeParams.fromDriver;
  }
  getSQLType() {
    return this.sqlName;
  }
  mapFromDriverValue(value) {
    return typeof this.mapFrom === "function" ? this.mapFrom(value) : value;
  }
  mapToDriverValue(value) {
    return typeof this.mapTo === "function" ? this.mapTo(value) : value;
  }
}
function customType(customTypeParams) {
  return (a, b) => {
    const { name, config } = getColumnNameAndConfig(a, b);
    return new SQLiteCustomColumnBuilder(name, config, customTypeParams);
  };
}

// ../node_modules/drizzle-orm/sqlite-core/columns/integer.js
class SQLiteBaseIntegerBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteBaseIntegerBuilder";
  constructor(name, dataType, columnType) {
    super(name, dataType, columnType);
    this.config.autoIncrement = false;
  }
  primaryKey(config) {
    if (config?.autoIncrement) {
      this.config.autoIncrement = true;
    }
    this.config.hasDefault = true;
    return super.primaryKey();
  }
}

class SQLiteBaseInteger extends SQLiteColumn {
  static [entityKind] = "SQLiteBaseInteger";
  autoIncrement = this.config.autoIncrement;
  getSQLType() {
    return "integer";
  }
}

class SQLiteIntegerBuilder extends SQLiteBaseIntegerBuilder {
  static [entityKind] = "SQLiteIntegerBuilder";
  constructor(name) {
    super(name, "number", "SQLiteInteger");
  }
  build(table) {
    return new SQLiteInteger(table, this.config);
  }
}

class SQLiteInteger extends SQLiteBaseInteger {
  static [entityKind] = "SQLiteInteger";
}

class SQLiteTimestampBuilder extends SQLiteBaseIntegerBuilder {
  static [entityKind] = "SQLiteTimestampBuilder";
  constructor(name, mode) {
    super(name, "date", "SQLiteTimestamp");
    this.config.mode = mode;
  }
  defaultNow() {
    return this.default(sql`(cast((julianday('now') - 2440587.5)*86400000 as integer))`);
  }
  build(table) {
    return new SQLiteTimestamp(table, this.config);
  }
}

class SQLiteTimestamp extends SQLiteBaseInteger {
  static [entityKind] = "SQLiteTimestamp";
  mode = this.config.mode;
  mapFromDriverValue(value) {
    if (this.config.mode === "timestamp") {
      return new Date(value * 1000);
    }
    return new Date(value);
  }
  mapToDriverValue(value) {
    const unix = value.getTime();
    if (this.config.mode === "timestamp") {
      return Math.floor(unix / 1000);
    }
    return unix;
  }
}

class SQLiteBooleanBuilder extends SQLiteBaseIntegerBuilder {
  static [entityKind] = "SQLiteBooleanBuilder";
  constructor(name, mode) {
    super(name, "boolean", "SQLiteBoolean");
    this.config.mode = mode;
  }
  build(table) {
    return new SQLiteBoolean(table, this.config);
  }
}

class SQLiteBoolean extends SQLiteBaseInteger {
  static [entityKind] = "SQLiteBoolean";
  mode = this.config.mode;
  mapFromDriverValue(value) {
    return Number(value) === 1;
  }
  mapToDriverValue(value) {
    return value ? 1 : 0;
  }
}
function integer2(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (config?.mode === "timestamp" || config?.mode === "timestamp_ms") {
    return new SQLiteTimestampBuilder(name, config.mode);
  }
  if (config?.mode === "boolean") {
    return new SQLiteBooleanBuilder(name, config.mode);
  }
  return new SQLiteIntegerBuilder(name);
}

// ../node_modules/drizzle-orm/sqlite-core/columns/numeric.js
class SQLiteNumericBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteNumericBuilder";
  constructor(name) {
    super(name, "string", "SQLiteNumeric");
  }
  build(table) {
    return new SQLiteNumeric(table, this.config);
  }
}

class SQLiteNumeric extends SQLiteColumn {
  static [entityKind] = "SQLiteNumeric";
  mapFromDriverValue(value) {
    if (typeof value === "string")
      return value;
    return String(value);
  }
  getSQLType() {
    return "numeric";
  }
}

class SQLiteNumericNumberBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteNumericNumberBuilder";
  constructor(name) {
    super(name, "number", "SQLiteNumericNumber");
  }
  build(table) {
    return new SQLiteNumericNumber(table, this.config);
  }
}

class SQLiteNumericNumber extends SQLiteColumn {
  static [entityKind] = "SQLiteNumericNumber";
  mapFromDriverValue(value) {
    if (typeof value === "number")
      return value;
    return Number(value);
  }
  mapToDriverValue = String;
  getSQLType() {
    return "numeric";
  }
}

class SQLiteNumericBigIntBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteNumericBigIntBuilder";
  constructor(name) {
    super(name, "bigint", "SQLiteNumericBigInt");
  }
  build(table) {
    return new SQLiteNumericBigInt(table, this.config);
  }
}

class SQLiteNumericBigInt extends SQLiteColumn {
  static [entityKind] = "SQLiteNumericBigInt";
  mapFromDriverValue = BigInt;
  mapToDriverValue = String;
  getSQLType() {
    return "numeric";
  }
}
function numeric(a, b) {
  const { name, config } = getColumnNameAndConfig(a, b);
  const mode = config?.mode;
  return mode === "number" ? new SQLiteNumericNumberBuilder(name) : mode === "bigint" ? new SQLiteNumericBigIntBuilder(name) : new SQLiteNumericBuilder(name);
}

// ../node_modules/drizzle-orm/sqlite-core/columns/real.js
class SQLiteRealBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteRealBuilder";
  constructor(name) {
    super(name, "number", "SQLiteReal");
  }
  build(table) {
    return new SQLiteReal(table, this.config);
  }
}

class SQLiteReal extends SQLiteColumn {
  static [entityKind] = "SQLiteReal";
  getSQLType() {
    return "real";
  }
}
function real(name) {
  return new SQLiteRealBuilder(name ?? "");
}

// ../node_modules/drizzle-orm/sqlite-core/columns/text.js
class SQLiteTextBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteTextBuilder";
  constructor(name, config) {
    super(name, "string", "SQLiteText");
    this.config.enumValues = config.enum;
    this.config.length = config.length;
  }
  build(table) {
    return new SQLiteText(table, this.config);
  }
}

class SQLiteText extends SQLiteColumn {
  static [entityKind] = "SQLiteText";
  enumValues = this.config.enumValues;
  length = this.config.length;
  constructor(table, config) {
    super(table, config);
  }
  getSQLType() {
    return `text${this.config.length ? `(${this.config.length})` : ""}`;
  }
}

class SQLiteTextJsonBuilder extends SQLiteColumnBuilder {
  static [entityKind] = "SQLiteTextJsonBuilder";
  constructor(name) {
    super(name, "json", "SQLiteTextJson");
  }
  build(table) {
    return new SQLiteTextJson(table, this.config);
  }
}

class SQLiteTextJson extends SQLiteColumn {
  static [entityKind] = "SQLiteTextJson";
  getSQLType() {
    return "text";
  }
  mapFromDriverValue(value) {
    return JSON.parse(value);
  }
  mapToDriverValue(value) {
    return JSON.stringify(value);
  }
}
function text(a, b = {}) {
  const { name, config } = getColumnNameAndConfig(a, b);
  if (config.mode === "json") {
    return new SQLiteTextJsonBuilder(name);
  }
  return new SQLiteTextBuilder(name, config);
}

// ../node_modules/drizzle-orm/sqlite-core/columns/all.js
function getSQLiteColumnBuilders() {
  return {
    blob,
    customType,
    integer: integer2,
    numeric,
    real,
    text
  };
}

// ../node_modules/drizzle-orm/sqlite-core/table.js
var InlineForeignKeys = Symbol.for("drizzle:SQLiteInlineForeignKeys");

class SQLiteTable extends Table {
  static [entityKind] = "SQLiteTable";
  static Symbol = Object.assign({}, Table.Symbol, {
    InlineForeignKeys
  });
  [Table.Symbol.Columns];
  [InlineForeignKeys] = [];
  [Table.Symbol.ExtraConfigBuilder] = undefined;
}
function sqliteTableBase(name, columns, extraConfig, schema, baseName = name) {
  const rawTable = new SQLiteTable(name, schema, baseName);
  const parsedColumns = typeof columns === "function" ? columns(getSQLiteColumnBuilders()) : columns;
  const builtColumns = Object.fromEntries(Object.entries(parsedColumns).map(([name2, colBuilderBase]) => {
    const colBuilder = colBuilderBase;
    colBuilder.setName(name2);
    const column = colBuilder.build(rawTable);
    rawTable[InlineForeignKeys].push(...colBuilder.buildForeignKeys(column, rawTable));
    return [name2, column];
  }));
  const table = Object.assign(rawTable, builtColumns);
  table[Table.Symbol.Columns] = builtColumns;
  table[Table.Symbol.ExtraConfigColumns] = builtColumns;
  if (extraConfig) {
    table[SQLiteTable.Symbol.ExtraConfigBuilder] = extraConfig;
  }
  return table;
}
var sqliteTable = (name, columns, extraConfig) => {
  return sqliteTableBase(name, columns, extraConfig);
};

// src/schema.ts
var ts = (name) => integer2(name, { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date);
var users = sqliteTable("users", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  username: text("username").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  phone: text("phone").notNull().default(""),
  accountType: text("account_type", {
    enum: ["client", "professional", "company", "admin"]
  }).notNull().default("client"),
  location: text("location").notNull().default(""),
  status: text("status", { enum: ["active", "suspended"] }).notNull().default("active"),
  emailVerified: integer2("email_verified", { mode: "boolean" }).notNull().default(false),
  phoneVerified: integer2("phone_verified", { mode: "boolean" }).notNull().default(false),
  themePref: text("theme_pref", { enum: ["auto", "light", "dark"] }).notNull().default("light"),
  chatPublicKey: text("chat_public_key").notNull().default(""),
  langPref: text("lang_pref", { enum: ["es", "en"] }).notNull().default("es"),
  avatarBlobKey: text("avatar_blob_key").notNull().default(""),
  walletBalanceMxn: integer2("wallet_balance_mxn").notNull().default(0),
  mustChangePassword: integer2("must_change_password", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at")
});
var categories = sqliteTable("categories", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  blurb: text("blurb").notNull().default(""),
  icon: text("icon").notNull().default("briefcase")
});
var profiles = sqliteTable("profiles", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  userId: integer2("user_id").notNull().references(() => users.id),
  businessName: text("business_name").notNull().default(""),
  headline: text("headline").notNull().default(""),
  category: text("category").notNull().default(""),
  specialties: text("specialties").notNull().default(""),
  bio: text("bio").notNull().default(""),
  location: text("location").notNull().default(""),
  modality: text("modality", { enum: ["presencial", "remoto", "ambos"] }).notNull().default("ambos"),
  priceFrom: integer2("price_from").notNull().default(0),
  yearsExperience: integer2("years_experience").notNull().default(0),
  availableToday: integer2("available_today", { mode: "boolean" }).notNull().default(false),
  availabilityStatus: text("availability_status", {
    enum: ["disponible", "ocupado", "no_disponible", "pronto"]
  }).notNull().default("disponible"),
  stripeAccountId: text("stripe_account_id").notNull().default(""),
  payoutsEnabled: integer2("payouts_enabled", { mode: "boolean" }).notNull().default(false),
  payoutRequestedAt: integer2("payout_requested_at", { mode: "timestamp_ms" }),
  responseTime: text("response_time").notNull().default(""),
  bannerBlobKey: text("banner_blob_key").notNull().default(""),
  isVip: integer2("is_vip", { mode: "boolean" }).notNull().default(false),
  identityVerified: integer2("identity_verified", { mode: "boolean" }).notNull().default(false),
  credentialsReviewed: integer2("credentials_reviewed", { mode: "boolean" }).notNull().default(false),
  socialLinks: text("social_links").notNull().default(""),
  createdAt: ts("created_at")
});
var services = sqliteTable("services", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  profileId: integer2("profile_id").notNull().references(() => profiles.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  price: integer2("price").notNull().default(0),
  deliveryTime: text("delivery_time").notNull().default(""),
  active: integer2("active", { mode: "boolean" }).notNull().default(true),
  createdAt: ts("created_at")
});
var requests = sqliteTable("requests", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  clientId: integer2("client_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  category: text("category").notNull(),
  specialty: text("specialty").notNull().default(""),
  description: text("description").notNull().default(""),
  budget: integer2("budget").notNull().default(0),
  location: text("location").notNull().default(""),
  modality: text("modality", { enum: ["presencial", "remoto", "ambos"] }).notNull().default("ambos"),
  urgency: text("urgency", { enum: ["baja", "media", "alta"] }).notNull().default("media"),
  desiredDate: text("desired_date").notNull().default(""),
  status: text("status", {
    enum: ["open", "in_progress", "closed", "removed"]
  }).notNull().default("open"),
  createdAt: ts("created_at")
});
var proposals = sqliteTable("proposals", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  requestId: integer2("request_id").notNull().references(() => requests.id),
  professionalId: integer2("professional_id").notNull().references(() => users.id),
  serviceName: text("service_name").notNull(),
  description: text("description").notNull().default(""),
  scope: text("scope").notNull().default(""),
  price: integer2("price").notNull(),
  deliveryTime: text("delivery_time").notNull().default(""),
  deliverables: text("deliverables").notNull().default(""),
  terms: text("terms").notNull().default(""),
  status: text("status", {
    enum: ["sent", "accepted", "rejected", "changes_requested"]
  }).notNull().default("sent"),
  createdAt: ts("created_at")
});
var conversations = sqliteTable("conversations", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  clientId: integer2("client_id").notNull().references(() => users.id),
  professionalId: integer2("professional_id").notNull().references(() => users.id),
  requestId: integer2("request_id").references(() => requests.id),
  contractId: integer2("contract_id"),
  createdAt: ts("created_at")
});
var messages = sqliteTable("messages", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  conversationId: integer2("conversation_id").notNull().references(() => conversations.id),
  senderId: integer2("sender_id").notNull().references(() => users.id),
  body: text("body").notNull(),
  readAt: integer2("read_at", { mode: "timestamp_ms" }),
  createdAt: ts("created_at")
});
var favorites = sqliteTable("favorites", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  userId: integer2("user_id").notNull().references(() => users.id),
  profileId: integer2("profile_id").notNull().references(() => profiles.id),
  createdAt: ts("created_at")
});
var contracts = sqliteTable("contracts", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  proposalId: integer2("proposal_id").references(() => proposals.id),
  clientId: integer2("client_id").notNull().references(() => users.id),
  professionalId: integer2("professional_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  scope: text("scope").notNull().default(""),
  amount: integer2("amount").notNull(),
  status: text("status", {
    enum: [
      "pending_payment",
      "paid",
      "in_progress",
      "delivered",
      "completed",
      "cancelled",
      "refund_requested",
      "refunded",
      "disputed"
    ]
  }).notNull().default("pending_payment"),
  refundFromStatus: text("refund_from_status").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at")
});
var payments = sqliteTable("payments", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  userId: integer2("user_id").notNull().references(() => users.id),
  counterpartyId: integer2("counterparty_id").references(() => users.id),
  kind: text("kind", { enum: ["service", "subscription"] }).notNull(),
  contractId: integer2("contract_id").references(() => contracts.id),
  plan: text("plan").notNull().default(""),
  amount: integer2("amount").notNull(),
  method: text("method", { enum: ["card", "spei"] }).notNull().default("card"),
  status: text("status", {
    enum: ["confirmed_test", "refunded_test", "failed_test"]
  }).notNull().default("confirmed_test"),
  reference: text("reference").notNull(),
  commissionMxn: integer2("commission_mxn").notNull().default(0),
  proNetMxn: integer2("pro_net_mxn").notNull().default(0),
  createdAt: ts("created_at")
});
var payouts = sqliteTable("payouts", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  paymentId: integer2("payment_id").notNull().unique().references(() => payments.id),
  professionalId: integer2("professional_id").notNull().references(() => users.id),
  contractId: integer2("contract_id").notNull().references(() => contracts.id),
  grossMxn: integer2("gross_mxn").notNull(),
  commissionMxn: integer2("commission_mxn").notNull().default(0),
  netMxn: integer2("net_mxn").notNull().default(0),
  status: text("status", { enum: ["guaranteed", "reversed"] }).notNull().default("guaranteed"),
  reference: text("reference").notNull(),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at")
});
var securityEvents = sqliteTable("security_events", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull(),
  kind: text("kind", {
    enum: ["login_fail", "login_ok", "register", "honeypot"]
  }).notNull(),
  createdAt: ts("created_at")
});
var subscriptions = sqliteTable("subscriptions", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  userId: integer2("user_id").notNull().references(() => users.id),
  plan: text("plan", { enum: ["client", "professional"] }).notNull(),
  status: text("status", { enum: ["active", "cancelled", "past_due"] }).notNull().default("active"),
  priceMxn: integer2("price_mxn").notNull().default(50),
  startedAt: ts("started_at"),
  currentPeriodEnd: integer2("current_period_end", {
    mode: "timestamp_ms"
  }).notNull(),
  createdAt: ts("created_at")
});
var reviews = sqliteTable("reviews", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  contractId: integer2("contract_id").notNull().references(() => contracts.id),
  clientId: integer2("client_id").notNull().references(() => users.id),
  professionalId: integer2("professional_id").notNull().references(() => users.id),
  quality: integer2("quality").notNull(),
  communication: integer2("communication").notNull(),
  professionalism: integer2("professionalism").notNull(),
  punctuality: integer2("punctuality").notNull(),
  comment: text("comment").notNull().default(""),
  response: text("response").notNull().default(""),
  createdAt: ts("created_at")
});
var notifications = sqliteTable("notifications", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  userId: integer2("user_id").notNull().references(() => users.id),
  kind: text("kind").notNull(),
  text: text("text").notNull(),
  read: integer2("read", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at")
});
var verifications = sqliteTable("verifications", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  userId: integer2("user_id").notNull().references(() => users.id),
  kind: text("kind", {
    enum: ["identity", "credentials", "documents"]
  }).notNull(),
  detail: text("detail").notNull().default(""),
  cedulaBlobKey: text("cedula_blob_key").notNull().default(""),
  cedulaNumber: text("cedula_number").notNull().default(""),
  reviewNote: text("review_note").notNull().default(""),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  createdAt: ts("created_at")
});
var walletDeposits = sqliteTable("wallet_deposits", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  userId: integer2("user_id").notNull().references(() => users.id),
  grossMxn: integer2("gross_mxn").notNull(),
  feeMxn: integer2("fee_mxn").notNull().default(0),
  netMxn: integer2("net_mxn").notNull().default(0),
  method: text("method", { enum: ["card", "spei"] }).notNull().default("card"),
  status: text("status", { enum: ["confirmed_test"] }).notNull().default("confirmed_test"),
  reference: text("reference").notNull(),
  createdAt: ts("created_at")
});
var bookings = sqliteTable("bookings", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  clientId: integer2("client_id").notNull().references(() => users.id),
  professionalId: integer2("professional_id").notNull().references(() => users.id),
  profileId: integer2("profile_id").references(() => profiles.id),
  serviceId: integer2("service_id").references(() => services.id),
  date: text("date").notNull().default(""),
  time: text("time").notNull().default(""),
  durationMin: integer2("duration_min").notNull().default(60),
  modality: text("modality", { enum: ["presencial", "remoto"] }).notNull().default("remoto"),
  note: text("note").notNull().default(""),
  status: text("status", {
    enum: ["pending", "confirmed", "rescheduled", "cancelled", "completed"]
  }).notNull().default("pending"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at")
});
var profileViews = sqliteTable("profile_views", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  profileId: integer2("profile_id").notNull().references(() => profiles.id),
  viewerId: integer2("viewer_id"),
  createdAt: ts("created_at")
});
var projectTasks = sqliteTable("project_tasks", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  contractId: integer2("contract_id").notNull().references(() => contracts.id),
  authorId: integer2("author_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  done: integer2("done", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at")
});
var projectDeliverables = sqliteTable("project_deliverables", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  contractId: integer2("contract_id").notNull().references(() => contracts.id),
  authorId: integer2("author_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  note: text("note").notNull().default(""),
  status: text("status", {
    enum: ["pending", "delivered", "approved", "changes_requested"]
  }).notNull().default("pending"),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at")
});
var disputes = sqliteTable("disputes", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  contractId: integer2("contract_id").notNull().references(() => contracts.id),
  reporterId: integer2("reporter_id").notNull().references(() => users.id),
  reason: text("reason").notNull(),
  evidence: text("evidence").notNull().default(""),
  status: text("status", { enum: ["open", "in_review", "resolved"] }).notNull().default("open"),
  resolution: text("resolution").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at")
});
var reports = sqliteTable("reports", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  reporterId: integer2("reporter_id").notNull().references(() => users.id),
  targetType: text("target_type").notNull(),
  targetId: integer2("target_id").notNull(),
  reason: text("reason").notNull(),
  status: text("status", { enum: ["open", "resolved", "dismissed"] }).notNull().default("open"),
  createdAt: ts("created_at")
});
var supportEntries = sqliteTable("support_entries", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", {
    enum: ["sponsorship", "collaboration", "donation"]
  }).notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  organization: text("organization").notNull().default(""),
  tier: text("tier", { enum: ["aliado", "impulsor", "principal", ""] }).notNull().default(""),
  amountMxn: integer2("amount_mxn").notNull().default(0),
  message: text("message").notNull().default(""),
  donorPublic: integer2("donor_public", { mode: "boolean" }).notNull().default(true),
  status: text("status", {
    enum: ["pending", "active", "declined", "completed"]
  }).notNull().default("pending"),
  reference: text("reference").notNull().default(""),
  createdAt: ts("created_at"),
  updatedAt: ts("updated_at")
});
var abuseEvents = sqliteTable("abuse_events", {
  id: integer2("id").primaryKey({ autoIncrement: true }),
  actorKey: text("actor_key").notNull(),
  kind: text("kind").notNull(),
  blocked: integer2("blocked", { mode: "boolean" }).notNull().default(false),
  createdAt: ts("created_at")
});
var appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
  updatedAt: ts("updated_at")
});

// src/actions.ts
function legacyHash(pw) {
  let h1 = 3735928559 ^ pw.length;
  let h2 = 1103547991 ^ pw.length;
  const s = `kyva::${pw}::agency`;
  for (let i = 0;i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ h1 >>> 16, 2246822507) ^ Math.imul(h2 ^ h2 >>> 13, 3266489909);
  h2 = Math.imul(h2 ^ h2 >>> 16, 2246822507) ^ Math.imul(h1 ^ h1 >>> 13, 3266489909);
  return `${(h2 >>> 0).toString(16)}${(h1 >>> 0).toString(16)}`;
}
function randomSalt() {
  const bytes = new Uint8Array(16);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0;i < bytes.length; i++)
      bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function kdfV2(pw, salt) {
  let h1 = 3735928559 ^ pw.length;
  let h2 = 1103547991 ^ pw.length;
  const s = `kyva2::${salt}::${pw}`;
  for (let round = 0;round < 60000; round++) {
    for (let i = 0;i < s.length; i++) {
      const ch = s.charCodeAt(i) ^ round & 255;
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch ^ h1, 1597334677);
    }
    h1 = Math.imul(h1 ^ h1 >>> 16, 2246822507) ^ Math.imul(h2 ^ h2 >>> 13, 3266489909);
    h2 = Math.imul(h2 ^ h2 >>> 16, 2246822507) ^ Math.imul(h1 ^ h1 >>> 13, 3266489909);
  }
  return `${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`;
}
function hexToBytes(hex) {
  const out = new Uint8Array(Math.floor(hex.length / 2));
  for (let i = 0;i < out.length; i++)
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}
function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
var PBKDF2_ITERATIONS = 210000;
async function pbkdf2Hex(pw, saltHex, iterations) {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle)
      return null;
    const key = await subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
    const bits = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: hexToBytes(saltHex), iterations }, key, 256);
    return bytesToHex(new Uint8Array(bits));
  } catch {
    return null;
  }
}
async function hashPassword(pw) {
  const salt = randomSalt();
  const digest = await pbkdf2Hex(pw, salt, PBKDF2_ITERATIONS);
  if (digest)
    return `v3$${salt}$${PBKDF2_ITERATIONS}$${digest}`;
  return `v2$${salt}$${kdfV2(pw, salt)}`;
}
async function burnPasswordCycle(pw) {
  await pbkdf2Hex(pw, "6b7976612d73656375726974792d7633", PBKDF2_ITERATIONS);
}
function safeEqual(a, b) {
  if (a.length !== b.length)
    return false;
  let diff = 0;
  for (let i = 0;i < a.length; i++)
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function verifyPassword(pw, stored) {
  if (stored.startsWith("v3$")) {
    const parts = stored.split("$");
    const salt = parts[1] ?? "";
    const iterations = Number(parts[2] ?? PBKDF2_ITERATIONS) || PBKDF2_ITERATIONS;
    const digest = parts[3] ?? "";
    const derived = await pbkdf2Hex(pw, salt, iterations);
    return derived !== null && safeEqual(derived, digest) ? "v3" : null;
  }
  if (stored.startsWith("v2$")) {
    const parts = stored.split("$");
    const salt = parts[1] ?? "";
    const digest = parts[2] ?? "";
    return safeEqual(kdfV2(pw, salt), digest) ? "v2" : null;
  }
  return safeEqual(legacyHash(pw), stored) ? "legacy" : null;
}
var COMMON_PASSWORDS = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "password",
  "password1",
  "password123",
  "qwerty123",
  "qwertyuiop",
  "11111111",
  "123123123",
  "abc12345",
  "iloveyou",
  "admin123",
  "letmein123",
  "welcome123",
  "mexico123",
  "kyva1234",
  "kyvaagency",
  "contrasena",
  "contrase\xF1a",
  "12345678a",
  "87654321",
  "00000000",
  "facebook",
  "google123",
  "secreto123",
  "estrella",
  "princesa",
  "chivas123",
  "america1"
]);
function assertPasswordStrength(pw, email) {
  const lower = pw.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    throw new Error("Esa contrase\xF1a es demasiado com\xFAn y aparece en filtraciones conocidas. Elige una distinta, con una frase que solo t\xFA sepas.");
  }
  const local = email.split("@")[0] ?? "";
  if (local.length >= 4 && lower.includes(local)) {
    throw new Error("Tu contrase\xF1a no puede contener tu correo. Elige una distinta.");
  }
  if (!/[a-z\u00E1\u00E9\u00ED\u00F3\u00FA\u00F1\u00FC]/.test(pw)) {
    throw new Error("Tu contrase\xF1a necesita al menos una letra min\xFAscula.");
  }
  if (!/[A-Z\u00C1\u00C9\u00CD\u00D3\u00DA\u00D1\u00DC]/.test(pw)) {
    throw new Error("Tu contrase\xF1a necesita al menos una letra may\xFAscula.");
  }
  if (!/[0-9]/.test(pw)) {
    throw new Error("Tu contrase\xF1a necesita al menos un n\xFAmero.");
  }
  if (!/[^A-Za-z\u00C1\u00C9\u00CD\u00D3\u00DA\u00DC\u00D1\u00E1\u00E9\u00ED\u00F3\u00FA\u00FC\u00F10-9]/.test(pw)) {
    throw new Error("Tu contrase\xF1a necesita al menos un s\xEDmbolo (por ejemplo !, #, $ o %).");
  }
}
var LOCKED_PASSWORD_HASH = "locked$admin-setup-required";
var ADMIN_USERNAME = "dilan.admin";
var ADMIN_SETUP_REQUIRED_MSG = "La cuenta de administrador a\xFAn no est\xE1 activada. Act\xEDvala desde la ruta de administraci\xF3n (/admin) con tu c\xF3digo de activaci\xF3n de un solo uso y establece ah\xED tu contrase\xF1a.";
async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function assertAccountActive(db, userId) {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const u = rows[0];
  if (!u)
    throw new Error("La cuenta ya no existe. Inicia sesi\xF3n de nuevo.");
  if (u.status === "suspended") {
    await db.insert(abuseEvents).values({ actorKey: `user:${userId}`, kind: "suspended_write", blocked: true });
    throw new Error("Esta cuenta est\xE1 suspendida. Contacta a soporte KYVA.");
  }
}
var PAYMENT_PROVIDER = {
  name: "Stripe Connect",
  accountConnected: true,
  liveCharges: false,
  mode: "test",
  commissionRate: 0.05
};
function splitServicePayment(amount) {
  const commission = Math.round(amount * PAYMENT_PROVIDER.commissionRate);
  return { commission, proNet: amount - commission };
}
var WALLET_DEPOSIT_FEE_RATE = 0.02;
async function getSetting(db, key) {
  const rows = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
  return rows[0]?.value ?? "";
}
async function setSetting(db, key, value) {
  const now = new Date;
  const existing = await db.select().from(appSettings).where(eq(appSettings.key, key)).limit(1);
  if (existing.length > 0) {
    await db.update(appSettings).set({ value, updatedAt: now }).where(eq(appSettings.key, key));
  } else {
    await db.insert(appSettings).values({ key, value, updatedAt: now });
  }
}
async function googleClient(db) {
  const clientId = await getSetting(db, "google_client_id");
  const clientSecret = await getSetting(db, "google_client_secret");
  return { clientId, clientSecret, configured: clientId !== "" && clientSecret !== "" };
}
function randomToken(bytesLen) {
  const bytes = new Uint8Array(bytesLen);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0;i < bytes.length; i++)
      bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
var IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp"];
function decodeImageUpload(dataBase64, mimeType) {
  if (!IMAGE_MIMES.includes(mimeType)) {
    throw new Error("Formato no compatible. Sube una imagen JPG, PNG o WebP.");
  }
  const bytes = new Uint8Array(Buffer.from(dataBase64, "base64"));
  if (bytes.length < 100)
    throw new Error("La imagen est\xE1 vac\xEDa o da\xF1ada.");
  if (bytes.length > 6000000)
    throw new Error("La imagen es demasiado grande (m\xE1ximo 6 MB).");
  const isJpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const isPng = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[4] === 13 && bytes[5] === 10 && bytes[6] === 26 && bytes[7] === 10;
  const isWebp = bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70 && bytes[8] === 87 && bytes[9] === 69 && bytes[10] === 66 && bytes[11] === 80;
  const matches = mimeType === "image/jpeg" && isJpeg || mimeType === "image/png" && isPng || mimeType === "image/webp" && isWebp;
  if (!matches) {
    throw new Error("El archivo no es una imagen v\xE1lida del formato indicado. Sube una imagen JPG, PNG o WebP real.");
  }
  return bytes;
}
var DEPLOYMENT = {
  publicUrl: "https://kyvaagency.vercel.app",
  host: "kyvaagency.vercel.app",
  platform: "Vercel",
  ssl: "Autom\xE1tico y gratuito en Vercel (HTTPS, renovaci\xF3n autom\xE1tica)",
  buildCommand: "HATCH_SPACES_BUILD_DRIVER=1 bun run build",
  outputDirectory: "client/dist",
  database: "Persistente en producci\xF3n: base libSQL (Turso) del propietario v\xEDa DATABASE_URL \u2014 las funciones de Vercel (api/actions.ts) corren las mismas acciones contra ella, aplican las migraciones al primer uso y el cat\xE1logo con los perfiles se siembra solo; las im\xE1genes (avatares, portadas, c\xE9dulas) viven en la misma base y se sirven con api/blob.ts",
  realtime: "KYVA CONNECT y notificaciones con actualizaci\xF3n en vivo por sondeo (mensajes 2.5 s, bandeja 4 s, notificaciones 8 s, contadores 10 s)"
};
async function recentSecurityEvents(db, email, kind, minutes) {
  const since = new Date(Date.now() - minutes * 60000);
  const rows = await db.select().from(securityEvents).where(and(eq(securityEvents.email, email), eq(securityEvents.kind, kind)));
  return rows.filter((r) => r.createdAt >= since).length;
}
async function logSecurityEvent(db, email, kind) {
  await db.insert(securityEvents).values({ email, kind });
}
async function enforceRateLimit(db, actorKey, kind, max, windowMinutes) {
  const since = new Date(Date.now() - windowMinutes * 60000);
  const rows = await db.select().from(abuseEvents).where(and(eq(abuseEvents.actorKey, actorKey), eq(abuseEvents.kind, kind)));
  const recent = rows.filter((r) => r.createdAt >= since).length;
  const blocked = recent >= max;
  await db.insert(abuseEvents).values({ actorKey, kind, blocked });
  if (blocked) {
    throw new Error("Demasiada actividad en poco tiempo. Por seguridad, espera unos minutos e int\xE9ntalo de nuevo.");
  }
}
function ref(prefix) {
  const bytes = new Uint8Array(9);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0;i < bytes.length; i++)
      bytes[i] = Math.floor(Math.random() * 256);
  }
  const rand = Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}
async function notify(db, userId, kind, text) {
  await db.insert(notifications).values({ userId, kind, text });
}
async function activeSub(db, userId, plan) {
  const rows = await db.select().from(subscriptions).where(and(eq(subscriptions.userId, userId), eq(subscriptions.plan, plan), eq(subscriptions.status, "active")));
  const now = Date.now();
  return rows.find((r) => r.currentPeriodEnd.getTime() > now) ?? null;
}
function normalizeText(s) {
  return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
function stemWord(w) {
  let stem = w;
  if (stem.length > 4 && stem.endsWith("s"))
    stem = stem.slice(0, -1);
  if (stem.length > 4 && /[aeo]$/.test(stem))
    stem = stem.slice(0, -1);
  return stem;
}
function textMatches(haystack, query) {
  const hay = normalizeText(haystack);
  return normalizeText(query).split(/\s+/).filter(Boolean).every((w) => hay.includes(w) || hay.includes(stemWord(w)));
}
async function ratingFor(db, professionalUserId) {
  const rows = await db.select().from(reviews).where(eq(reviews.professionalId, professionalUserId));
  if (rows.length === 0)
    return { rating: null, reviewCount: 0 };
  const avg = rows.reduce((a, r) => a + (r.quality + r.communication + r.professionalism + r.punctuality) / 4, 0) / rows.length;
  return { rating: Math.round(avg * 10) / 10, reviewCount: rows.length };
}
var userShape = object({
  id: number2(),
  name: string2(),
  email: string2(),
  phone: string2(),
  accountType: string2(),
  location: string2(),
  status: string2(),
  emailVerified: boolean2(),
  phoneVerified: boolean2(),
  themePref: string2(),
  langPref: string2(),
  avatarUrl: string2(),
  walletBalanceMxn: number2(),
  mustChangePassword: boolean2(),
  createdAt: string2()
});
async function blobUrl(ctx, key) {
  if (!key)
    return "";
  try {
    return await ctx.blobs.getUrl(key);
  } catch {
    return "";
  }
}
function toUser(u, avatarUrl = "") {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone,
    accountType: u.accountType,
    location: u.location,
    status: u.status,
    emailVerified: u.emailVerified,
    phoneVerified: u.phoneVerified,
    themePref: u.themePref,
    langPref: u.langPref,
    avatarUrl,
    walletBalanceMxn: u.walletBalanceMxn,
    mustChangePassword: u.mustChangePassword,
    createdAt: u.createdAt.toISOString()
  };
}
var profileShape = object({
  id: number2(),
  userId: number2(),
  ownerName: string2(),
  businessName: string2(),
  headline: string2(),
  category: string2(),
  specialties: array(string2()),
  bio: string2(),
  location: string2(),
  modality: string2(),
  priceFrom: number2(),
  yearsExperience: number2(),
  availableToday: boolean2(),
  availabilityStatus: string2(),
  responseTime: string2(),
  identityVerified: boolean2(),
  credentialsReviewed: boolean2(),
  emailVerified: boolean2(),
  phoneVerified: boolean2(),
  isCompany: boolean2(),
  socialLinks: string2(),
  avatarUrl: string2(),
  bannerUrl: string2(),
  isVip: boolean2(),
  rating: number2().nullable(),
  reviewCount: number2(),
  serviceCount: number2()
});
async function toProfile(db, p, ctx) {
  const owner = await db.select().from(users).where(eq(users.id, p.userId)).limit(1);
  const svcs = await db.select().from(services).where(and(eq(services.profileId, p.id), eq(services.active, true)));
  const { rating, reviewCount } = await ratingFor(db, p.userId);
  const o = owner[0];
  const avatarUrl = ctx && o ? await blobUrl(ctx, o.avatarBlobKey) : "";
  const bannerUrl = ctx ? await blobUrl(ctx, p.bannerBlobKey) : "";
  return {
    id: p.id,
    userId: p.userId,
    ownerName: o?.name ?? "",
    businessName: p.businessName,
    headline: p.headline,
    category: p.category,
    specialties: p.specialties ? p.specialties.split(",").map((s) => s.trim()).filter(Boolean) : [],
    bio: p.bio,
    location: p.location,
    modality: p.modality,
    priceFrom: p.priceFrom,
    yearsExperience: p.yearsExperience,
    availableToday: p.availableToday,
    availabilityStatus: p.availabilityStatus,
    responseTime: p.responseTime,
    identityVerified: p.identityVerified,
    credentialsReviewed: p.credentialsReviewed,
    emailVerified: o?.emailVerified ?? false,
    phoneVerified: o?.phoneVerified ?? false,
    isCompany: o?.accountType === "company",
    socialLinks: p.socialLinks,
    avatarUrl,
    bannerUrl,
    isVip: p.isVip,
    rating,
    reviewCount,
    serviceCount: svcs.length
  };
}
var CATEGORIES = [
  ["Legal", "legal", "Abogados y asesor\xEDa jur\xEDdica", "scale"],
  ["Salud y psicolog\xEDa", "salud-psicologia", "Psic\xF3logos, m\xE9dicos y terapeutas", "heart"],
  ["Dise\xF1o", "diseno", "Dise\xF1o gr\xE1fico, UX/UI y branding", "pen"],
  ["Tecnolog\xEDa", "tecnologia", "Desarrollo web, apps y soporte t\xE9cnico", "code"],
  ["Hogar y construcci\xF3n", "hogar-construccion", "Remodelaciones, arquitectura y oficios", "home"],
  ["Oficios t\xE9cnicos", "oficios", "Electricistas, plomeros, mec\xE1nicos y t\xE9cnicos", "wrench"],
  ["Finanzas y contabilidad", "finanzas", "Contadores, fiscalistas y asesores", "calculator"],
  ["Marketing", "marketing", "Agencias, publicidad y redes sociales", "megaphone"],
  ["Fotograf\xEDa y video", "fotografia-video", "Fot\xF3grafos y productores audiovisuales", "camera"],
  ["Educaci\xF3n", "educacion", "Profesores, tutores y cursos", "book"],
  ["Eventos", "eventos", "Organizaci\xF3n y servicios para eventos", "party"],
  ["Limpieza", "limpieza", "Servicios de limpieza profesional", "sparkles"],
  ["Transporte", "transporte", "Mudanzas, fletes y transporte", "truck"],
  ["Consultor\xEDa", "consultoria", "Consultores de negocio y estrategia", "compass"],
  ["Belleza y bienestar", "belleza", "Estilismo, spa y cuidado personal", "flower"]
];
async function ensureSeed(db) {
  const existingCats = await db.select().from(categories).limit(1);
  if (existingCats.length === 0) {
    for (const [name, slug, blurb, icon] of CATEGORIES) {
      await db.insert(categories).values({ name, slug, blurb, icon });
    }
  }
  const mkUser = async (name, email, accountType, location, verified = true, passwordHash = LOCKED_PASSWORD_HASH, mustChangePassword = false, username = "") => {
    const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (existing[0])
      return existing[0].id;
    const [u] = await db.insert(users).values({
      name,
      email,
      username,
      passwordHash,
      accountType,
      location,
      emailVerified: verified,
      phoneVerified: verified,
      mustChangePassword
    }).returning({ id: users.id });
    return u.id;
  };
  const demoClient = await mkUser("Dilan Mart\xEDnez", "demo.cliente@kyva.agency", "client", "Cuauht\xE9moc, Ciudad de M\xE9xico");
  const demoPro = await mkUser("Dilan Mart\xEDnez", "demo.pro@kyva.agency", "professional", "Cuauht\xE9moc, Ciudad de M\xE9xico");
  await mkUser("Dilan", "admin@kyva.agency", "admin", "Ciudad de M\xE9xico", true, LOCKED_PASSWORD_HASH, true, ADMIN_USERNAME);
  const periodEnd = new Date(Date.now() + 30 * 86400000);
  const ensureSub = async (userId, plan) => {
    const subs = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(1);
    if (subs.length > 0)
      return;
    await db.insert(subscriptions).values({
      userId,
      plan,
      status: "active",
      currentPeriodEnd: periodEnd
    });
  };
  await ensureSub(demoClient, "client");
  await ensureSub(demoPro, "professional");
  const demoProfiles = await db.select().from(profiles).where(eq(profiles.userId, demoPro)).limit(1);
  if (demoProfiles.length === 0) {
    const [demoProfile] = await db.insert(profiles).values({
      userId: demoPro,
      businessName: "Asesor\xEDas Dilan Mart\xEDnez",
      headline: "Asesor\xEDa psicol\xF3gica y legal en l\xEDnea",
      category: "Salud y psicolog\xEDa",
      specialties: "Ansiedad, Estr\xE9s, Terapia de pareja, Asesor\xEDa legal",
      bio: "Asesor\xEDas psicol\xF3gicas en l\xEDnea por videollamada o llamada de voz, y asesor\xEDa legal profesional. Atenci\xF3n en Cuauht\xE9moc, Ciudad de M\xE9xico, y en l\xEDnea para todo M\xE9xico.",
      location: "Cuauht\xE9moc, Ciudad de M\xE9xico",
      modality: "remoto",
      priceFrom: 350,
      yearsExperience: 3,
      availableToday: true,
      identityVerified: true,
      credentialsReviewed: false
    }).returning({ id: profiles.id });
    await db.insert(services).values([
      {
        profileId: demoProfile.id,
        title: "Asesor\xEDa psicol\xF3gica en l\xEDnea (ansiedad, depresi\xF3n, pareja)",
        description: "Sesi\xF3n por videollamada o llamada de voz. Primera orientaci\xF3n y plan de acompa\xF1amiento.",
        price: 350,
        deliveryTime: "Cita el mismo d\xEDa"
      },
      {
        profileId: demoProfile.id,
        title: "Asesor\xEDa legal y jur\xEDdica",
        description: "Consulta legal profesional: divorcio, pensi\xF3n alimenticia, despido, contratos y materia mercantil. Presencial o por WhatsApp.",
        price: 450,
        deliveryTime: "Respuesta en 24 h"
      }
    ]);
  }
  const catalog = [
    {
      name: "Mariana Robles",
      email: "mariana.robles@catalogo.kyva.agency",
      business: "Robles & Asociados",
      headline: "Abogada familiar y de arrendamiento",
      category: "Legal",
      specialties: "Derecho familiar, Arrendamiento, Contratos",
      bio: "Abogada litigante con pr\xE1ctica en derecho familiar y arrendamiento en la Ciudad de M\xE9xico. Primera consulta de valoraci\xF3n sin costo.",
      location: "Benito Ju\xE1rez, Ciudad de M\xE9xico",
      modality: "ambos",
      priceFrom: 800,
      years: 9,
      available: true,
      identity: true,
      credentials: true,
      services: [["Consulta legal de valoraci\xF3n", "Revisi\xF3n de tu caso y ruta legal recomendada.", 800, "24 h"], ["Demanda de arrendamiento", "Gesti\xF3n completa del juicio de arrendamiento.", 6500, "Seg\xFAn juzgado"]]
    },
    {
      name: "Jorge C\xE1rdenas",
      email: "jorge.cardenas@catalogo.kyva.agency",
      business: "C\xE1rdenas Digital",
      headline: "Desarrollador web \u2014 tiendas en l\xEDnea y sitios corporativos",
      category: "Tecnolog\xEDa",
      specialties: "Tiendas en l\xEDnea, Sitios web, Aplicaciones web",
      bio: "Desarrollo sitios y tiendas en l\xEDnea r\xE1pidas, seguras y listas para vender. Trabajo 100% remoto con entregas por etapas.",
      location: "Guadalajara, Jalisco",
      modality: "remoto",
      priceFrom: 4500,
      years: 7,
      available: true,
      identity: true,
      credentials: false,
      services: [["Tienda en l\xEDnea completa", "Cat\xE1logo, pagos y env\xEDos configurados.", 12000, "3 semanas"], ["Sitio web corporativo", "Dise\xF1o y desarrollo de sitio institucional.", 6500, "2 semanas"]]
    },
    {
      name: "Luc\xEDa Ferrer",
      email: "lucia.ferrer@catalogo.kyva.agency",
      business: "Estudio Ferrer",
      headline: "Dise\xF1adora gr\xE1fica y de marca",
      category: "Dise\xF1o",
      specialties: "Identidad visual, Branding, Dise\xF1o editorial",
      bio: "Identidades visuales con criterio editorial: logotipo, sistema gr\xE1fico y manual de marca para negocios que quieren verse serios.",
      location: "Monterrey, Nuevo Le\xF3n",
      modality: "remoto",
      priceFrom: 2500,
      years: 6,
      available: false,
      identity: true,
      credentials: false,
      services: [["Identidad visual completa", "Logotipo, paleta, tipograf\xEDa y manual de uso.", 8500, "2 semanas"]]
    },
    {
      name: "Andr\xE9s Molina",
      email: "andres.molina@catalogo.kyva.agency",
      business: "Taller Molina",
      headline: "Electricista certificado \u2014 instalaciones y fallas",
      category: "Oficios t\xE9cnicos",
      specialties: "Instalaciones el\xE9ctricas, Tableros, Fallas y cortos",
      bio: "Electricista con 12 a\xF1os de experiencia en vivienda y comercio. Diagn\xF3stico a domicilio y trabajo garantizado por escrito.",
      location: "Ecatepec, Estado de M\xE9xico",
      modality: "presencial",
      priceFrom: 450,
      years: 12,
      available: true,
      identity: true,
      credentials: true,
      services: [["Diagn\xF3stico y reparaci\xF3n de falla", "Visita, diagn\xF3stico y reparaci\xF3n menor incluida.", 650, "El mismo d\xEDa"]]
    },
    {
      name: "Valeria Sosa",
      email: "valeria.sosa@catalogo.kyva.agency",
      business: "Sosa Contadores",
      headline: "Contadora \u2014 impuestos y n\xF3mina para PyMEs",
      category: "Finanzas y contabilidad",
      specialties: "Impuestos, N\xF3mina, Facturaci\xF3n",
      bio: "Contabilidad mensual para PyMEs y personas f\xEDsicas con actividad empresarial. Declaraciones, n\xF3mina y facturaci\xF3n al d\xEDa.",
      location: "Puebla, Puebla",
      modality: "ambos",
      priceFrom: 1200,
      years: 8,
      available: true,
      identity: true,
      credentials: true,
      services: [["Contabilidad mensual PyME", "Declaraciones, n\xF3mina y reportes mensuales.", 1800, "Mensual"]]
    },
    {
      name: "Rodrigo Paz",
      email: "rodrigo.paz@catalogo.kyva.agency",
      business: "Paz Arquitectura",
      headline: "Arquitecto \u2014 remodelaci\xF3n de vivienda",
      category: "Hogar y construcci\xF3n",
      specialties: "Remodelaci\xF3n, Proyectos ejecutivos, Interiorismo",
      bio: "Proyecto y supervisi\xF3n de remodelaciones de vivienda. Anteproyecto con presupuesto cerrado antes de construir.",
      location: "Quer\xE9taro, Quer\xE9taro",
      modality: "presencial",
      priceFrom: 3500,
      years: 11,
      available: false,
      identity: true,
      credentials: true,
      services: [["Anteproyecto de remodelaci\xF3n", "Levantamiento, propuesta y presupuesto cerrado.", 4500, "10 d\xEDas"]]
    },
    {
      name: "Camila Duarte",
      email: "camila.duarte@catalogo.kyva.agency",
      business: "Duarte Foto",
      headline: "Fot\xF3grafa de eventos y retrato corporativo",
      category: "Fotograf\xEDa y video",
      specialties: "Eventos sociales, Retrato corporativo, Producto",
      bio: "Cobertura fotogr\xE1fica de eventos y retrato corporativo con entrega digital en alta resoluci\xF3n en 72 horas.",
      location: "Ciudad de M\xE9xico",
      modality: "presencial",
      priceFrom: 2800,
      years: 5,
      available: true,
      identity: false,
      credentials: false,
      services: [["Cobertura de evento (4 h)", "Fotograf\xEDa ilimitada y galer\xEDa digital editada.", 4200, "Entrega en 72 h"]]
    },
    {
      name: "Fernanda Ibarra",
      email: "fernanda.ibarra@catalogo.kyva.agency",
      business: "Ibarra Marketing",
      headline: "Agencia de marketing digital para negocios locales",
      category: "Marketing",
      specialties: "Redes sociales, Publicidad digital, Contenido",
      bio: "Estrategia y contenido mensual para negocios locales: calendario, dise\xF1o, pauta y reportes claros de resultados.",
      location: "M\xE9rida, Yucat\xE1n",
      modality: "remoto",
      priceFrom: 3900,
      years: 6,
      available: true,
      identity: true,
      credentials: false,
      services: [["Gesti\xF3n mensual de redes", "Contenido, dise\xF1o y pauta b\xE1sica incluidos.", 5500, "Mensual"]]
    }
  ];
  for (const c of catalog) {
    const already = await db.select().from(users).where(eq(users.email, c.email)).limit(1);
    if (already.length > 0)
      continue;
    const uid = await mkUser(c.name, c.email, "professional", c.location);
    const [p] = await db.insert(profiles).values({
      userId: uid,
      businessName: c.business,
      headline: c.headline,
      category: c.category,
      specialties: c.specialties,
      bio: c.bio,
      location: c.location,
      modality: c.modality,
      priceFrom: c.priceFrom,
      yearsExperience: c.years,
      availableToday: c.available,
      identityVerified: c.identity,
      credentialsReviewed: c.credentials
    }).returning({ id: profiles.id });
    for (const [title, description, price, deliveryTime] of c.services) {
      await db.insert(services).values({ profileId: p.id, title, description, price, deliveryTime });
    }
  }
  const reqClients = [
    ["Paola Mendieta", "paola.mendieta@catalogo.kyva.agency"],
    ["H\xE9ctor Luna", "hector.luna@catalogo.kyva.agency"],
    ["Sof\xEDa Navarro", "sofia.navarro@catalogo.kyva.agency"]
  ];
  const clientIds = [];
  for (const [n, e] of reqClients)
    clientIds.push(await mkUser(n, e, "client", "Ciudad de M\xE9xico"));
  const seededReqs = await db.select().from(requests).where(inArray(requests.clientId, clientIds)).limit(1);
  if (seededReqs.length > 0)
    return;
  const starterRequests = [
    [0, "Necesito un abogado de arrendamiento: conflicto con mi arrendador", "Legal", "Arrendamiento", "Mi arrendador se niega a devolver el dep\xF3sito y amenaza con cambiar la cerradura. Necesito asesor\xEDa y, si procede, iniciar el juicio de arrendamiento.", 3000, "Benito Ju\xE1rez, Ciudad de M\xE9xico", "ambos", "alta"],
    [1, "Tienda en l\xEDnea para mi negocio de reposter\xEDa", "Tecnolog\xEDa", "Tiendas en l\xEDnea", "Vendo pasteles por encargo y quiero una tienda en l\xEDnea con pagos y agenda de entregas en Guadalajara.", 1e4, "Guadalajara, Jalisco", "remoto", "media"],
    [2, "Remodelaci\xF3n de cocina en casa de dos plantas", "Hogar y construcci\xF3n", "Remodelaci\xF3n", "Busco arquitecto o contratista para remodelar una cocina de 12 m\xB2: demolici\xF3n, instalaciones, mobiliario y acabados.", 85000, "Quer\xE9taro, Quer\xE9taro", "presencial", "media"],
    [0, "Sesiones de terapia para manejo de ansiedad", "Salud y psicolog\xEDa", "Ansiedad", "Busco psic\xF3logo o psic\xF3loga para sesiones semanales por videollamada, con experiencia en ansiedad.", 0, "En l\xEDnea", "remoto", "media"],
    [1, "Fot\xF3grafo para boda civil, 60 invitados", "Fotograf\xEDa y video", "Eventos sociales", "Cobertura de ceremonia y recepci\xF3n, aproximadamente 5 horas, en la Ciudad de M\xE9xico.", 6000, "Coyoac\xE1n, Ciudad de M\xE9xico", "presencial", "baja"]
  ];
  for (const [ci, title, category, specialty, description, budget, location, modality, urgency] of starterRequests) {
    await db.insert(requests).values({
      clientId: clientIds[ci],
      title,
      category,
      specialty,
      description,
      budget,
      location,
      modality,
      urgency
    });
  }
}
var SHOWCASE_PROFILES = [
  {
    name: "Denisse Figueroa D\xEDaz",
    email: "denisse.figueroa@catalogo.kyva.agency",
    business: "Psicolog\xEDa Denisse Figueroa",
    headline: "Psic\xF3loga \u2014 ansiedad, depresi\xF3n y terapia de pareja",
    category: "Salud y psicolog\xEDa",
    specialties: "Ansiedad, Depresi\xF3n, Terapia de pareja, Estr\xE9s, Autoestima",
    bio: "Psic\xF3loga con c\xE9dula profesional. Acompa\xF1amiento terap\xE9utico en l\xEDnea por videollamada y presencial: ansiedad, depresi\xF3n, estr\xE9s, autoestima y terapia de pareja, con un plan de trabajo claro desde la primera sesi\xF3n.",
    location: "Cuauht\xE9moc, Ciudad de M\xE9xico",
    modality: "ambos",
    priceFrom: 350,
    years: 6,
    services: [
      ["Sesi\xF3n de terapia psicol\xF3gica en l\xEDnea", "Sesi\xF3n individual por videollamada o llamada de voz: valoraci\xF3n, orientaci\xF3n y plan de acompa\xF1amiento.", 350, "Cita el mismo d\xEDa"],
      ["Terapia de pareja", "Sesi\xF3n para parejas por videollamada: comunicaci\xF3n, acuerdos y seguimiento entre sesiones.", 500, "Cita en 24 h"]
    ]
  },
  {
    name: "Araceli Mart\xEDnez",
    email: "araceli.martinez@catalogo.kyva.agency",
    business: "Mart\xEDnez Legal",
    headline: "Abogada \u2014 derecho familiar, civil y mercantil",
    category: "Legal",
    specialties: "Derecho familiar, Divorcio, Pensi\xF3n alimenticia, Contratos, Despido",
    bio: "Abogada con c\xE9dula profesional. Asesor\xEDa legal clara y directa en materia familiar, civil y mercantil: divorcio, pensi\xF3n alimenticia, contratos, despido y conflictos entre particulares, presencial o por WhatsApp.",
    location: "Benito Ju\xE1rez, Ciudad de M\xE9xico",
    modality: "ambos",
    priceFrom: 450,
    years: 10,
    services: [
      ["Asesor\xEDa legal y jur\xEDdica", "Consulta profesional sobre tu caso: qu\xE9 procede, qu\xE9 documentos necesitas y cu\xE1l es la ruta recomendada.", 450, "Respuesta en 24 h"],
      ["Revisi\xF3n y elaboraci\xF3n de contratos", "Revisi\xF3n de contratos civiles y mercantiles con observaciones por escrito y ajustes incluidos.", 1200, "48 h"]
    ]
  },
  {
    name: "N\xE9stor Dilan Dur\xE1n Mart\xEDnez",
    email: "nestor.duran@catalogo.kyva.agency",
    business: "Dur\xE1n Studio",
    headline: "Dise\xF1ador y desarrollador web \u2014 marcas y sitios que venden",
    category: "Dise\xF1o",
    specialties: "Identidad visual, Desarrollo web, UX/UI, Tiendas en l\xEDnea",
    bio: "Dise\xF1ador y desarrollador con c\xE9dula profesional. Identidad visual, sitios web y tiendas en l\xEDnea con dise\xF1o editorial y c\xF3digo limpio: del concepto al sitio publicado, con entregas por etapas y trabajo 100% remoto.",
    location: "Ciudad de M\xE9xico",
    modality: "remoto",
    priceFrom: 2500,
    years: 5,
    services: [
      ["Identidad visual para tu negocio", "Logotipo, paleta, tipograf\xEDa y gu\xEDa de uso para que tu marca se vea profesional en todos lados.", 3500, "1 semana"],
      ["Sitio web profesional", "Dise\xF1o y desarrollo de sitio web r\xE1pido y responsive, listo para recibir clientes.", 6500, "2 semanas"]
    ]
  }
];
async function ensureShowcaseProfiles(db) {
  let created = 0;
  for (const s of SHOWCASE_PROFILES) {
    const existing = await db.select().from(users).where(eq(users.email, s.email)).limit(1);
    if (existing.length > 0)
      continue;
    const [u] = await db.insert(users).values({
      name: s.name,
      email: s.email,
      passwordHash: LOCKED_PASSWORD_HASH,
      accountType: "professional",
      location: s.location,
      emailVerified: true,
      phoneVerified: true
    }).returning({ id: users.id });
    const [p] = await db.insert(profiles).values({
      userId: u.id,
      businessName: s.business,
      headline: s.headline,
      category: s.category,
      specialties: s.specialties,
      bio: s.bio,
      location: s.location,
      modality: s.modality,
      priceFrom: s.priceFrom,
      yearsExperience: s.years,
      availableToday: true,
      identityVerified: true,
      credentialsReviewed: true
    }).returning({ id: profiles.id });
    for (const [title, description, price, deliveryTime] of s.services) {
      await db.insert(services).values({ profileId: p.id, title, description, price, deliveryTime });
    }
    created++;
  }
  return { created, present: SHOWCASE_PROFILES.length };
}
async function ensureCatalogSeed(db) {
  await ensureSeed(db);
  await ensureShowcaseProfiles(db);
}
var categoryShape = object({
  id: number2(),
  name: string2(),
  slug: string2(),
  blurb: string2(),
  icon: string2(),
  professionalCount: number2(),
  requestCount: number2()
});
var serviceShape = object({
  id: number2(),
  profileId: number2(),
  title: string2(),
  description: string2(),
  price: number2(),
  deliveryTime: string2(),
  active: boolean2()
});
var requestShape = object({
  id: number2(),
  clientId: number2(),
  clientName: string2(),
  title: string2(),
  category: string2(),
  specialty: string2(),
  description: string2(),
  budget: number2(),
  location: string2(),
  modality: string2(),
  urgency: string2(),
  desiredDate: string2(),
  status: string2(),
  proposalCount: number2(),
  createdAt: string2()
});
async function toRequest(db, r) {
  const client = await db.select().from(users).where(eq(users.id, r.clientId)).limit(1);
  const props = await db.select().from(proposals).where(eq(proposals.requestId, r.id));
  return {
    id: r.id,
    clientId: r.clientId,
    clientName: client[0]?.name ?? "",
    title: r.title,
    category: r.category,
    specialty: r.specialty,
    description: r.description,
    budget: r.budget,
    location: r.location,
    modality: r.modality,
    urgency: r.urgency,
    desiredDate: r.desiredDate,
    status: r.status,
    proposalCount: props.length,
    createdAt: r.createdAt.toISOString()
  };
}
var proposalShape = object({
  id: number2(),
  requestId: number2(),
  professionalId: number2(),
  professionalName: string2(),
  serviceName: string2(),
  description: string2(),
  scope: string2(),
  price: number2(),
  deliveryTime: string2(),
  deliverables: string2(),
  terms: string2(),
  status: string2(),
  createdAt: string2()
});
async function toProposal(db, p) {
  const pro = await db.select().from(users).where(eq(users.id, p.professionalId)).limit(1);
  return {
    id: p.id,
    requestId: p.requestId,
    professionalId: p.professionalId,
    professionalName: pro[0]?.name ?? "",
    serviceName: p.serviceName,
    description: p.description,
    scope: p.scope,
    price: p.price,
    deliveryTime: p.deliveryTime,
    deliverables: p.deliverables,
    terms: p.terms,
    status: p.status,
    createdAt: p.createdAt.toISOString()
  };
}
var subscriptionShape = object({
  id: number2(),
  plan: string2(),
  status: string2(),
  priceMxn: number2(),
  startedAt: string2(),
  currentPeriodEnd: string2()
});
function toSub(s) {
  return {
    id: s.id,
    plan: s.plan,
    status: s.status,
    priceMxn: s.priceMxn,
    startedAt: s.startedAt.toISOString(),
    currentPeriodEnd: s.currentPeriodEnd.toISOString()
  };
}
var okResponse = object({ ok: literal(true) });
var refundResolutionResponse = object({
  ok: literal(true),
  decision: _enum(["approved", "rejected"]),
  refundedAmount: number2(),
  commissionReversed: number2(),
  proNetReversed: number2()
});
var SPONSOR_TIERS = {
  aliado: 1500,
  impulsor: 4000,
  principal: 9000
};
var supportSubmitResponse = object({
  ok: literal(true),
  reference: string2(),
  status: string2()
});
var Actions = {
  bootstrap: defineAction({
    description: "Loads KYVA's home data: categories with counts, featured professionals, latest open requests and popular services.",
    request: object({}),
    response: object({
      categories: array(categoryShape),
      featured: array(profileShape),
      latestRequests: array(requestShape),
      popularServices: array(serviceShape.extend({
        professionalName: string2(),
        category: string2(),
        location: string2()
      })),
      counts: object({
        professionals: number2(),
        requests: number2(),
        services: number2(),
        categories: number2(),
        verified: number2(),
        completedContracts: number2()
      })
    }),
    async handler(ctx) {
      const db = ctx.db();
      await ensureSeed(db);
      await ensureShowcaseProfiles(db);
      const cats = await db.select().from(categories);
      const allProfiles = await db.select().from(profiles);
      const openReqs = await db.select().from(requests).where(eq(requests.status, "open")).orderBy(desc(requests.id));
      const categories2 = await Promise.all(cats.map(async (c) => ({
        id: c.id,
        name: c.name,
        slug: c.slug,
        blurb: c.blurb,
        icon: c.icon,
        professionalCount: allProfiles.filter((p) => p.category === c.name).length,
        requestCount: openReqs.filter((r) => r.category === c.name).length
      })));
      const featuredProfiles = [...allProfiles].sort((a, b) => Number(b.identityVerified) - Number(a.identityVerified)).slice(0, 6);
      const featured = await Promise.all(featuredProfiles.map((p) => toProfile(db, p, ctx)));
      const latestRequests = await Promise.all(openReqs.slice(0, 6).map((r) => toRequest(db, r)));
      const svcRows = await db.select().from(services).where(eq(services.active, true)).orderBy(desc(services.id)).limit(6);
      const popularServices = await Promise.all(svcRows.map(async (s) => {
        const prof = allProfiles.find((p) => p.id === s.profileId);
        return {
          id: s.id,
          profileId: s.profileId,
          title: s.title,
          description: s.description,
          price: s.price,
          deliveryTime: s.deliveryTime,
          active: s.active,
          professionalName: prof?.businessName || prof?.headline || "",
          category: prof?.category ?? "",
          location: prof?.location ?? ""
        };
      }));
      const completed = await db.select({ id: contracts.id }).from(contracts).where(eq(contracts.status, "completed"));
      return {
        categories: categories2,
        featured,
        latestRequests,
        popularServices,
        counts: {
          professionals: allProfiles.length,
          requests: openReqs.length,
          services: svcRows.length,
          categories: cats.length,
          verified: allProfiles.filter((p) => p.identityVerified).length,
          completedContracts: completed.length
        }
      };
    }
  }),
  register: defineAction({
    description: "Creates a KYVA account (client, professional or company) and returns the session user. Includes anti-bot honeypot and registration rate limiting.",
    request: object({
      name: string2().trim().min(2).max(80),
      email: string2().trim().email().max(120),
      password: string2().min(8).max(72),
      accountType: _enum(["client", "professional", "company"]),
      phone: string2().trim().max(20).default(""),
      location: string2().trim().max(120).default(""),
      website: string2().max(200).optional().default(""),
      formElapsedMs: number2().int().min(0).max(3600000).optional().default(0)
    }),
    response: object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db();
      await ensureSeed(db);
      const email = args.email.toLowerCase();
      if (args.website && args.website.trim() !== "") {
        await logSecurityEvent(db, email, "honeypot");
        throw new Error("No se pudo crear la cuenta. Int\xE9ntalo de nuevo.");
      }
      if (args.formElapsedMs > 0 && args.formElapsedMs < 1500) {
        await logSecurityEvent(db, email, "honeypot");
        throw new Error("No se pudo crear la cuenta. Int\xE9ntalo de nuevo.");
      }
      const recentRegs = await recentSecurityEvents(db, email, "register", 60);
      if (recentRegs >= 3) {
        throw new Error("Demasiados registros desde este correo. Espera una hora e int\xE9ntalo de nuevo.");
      }
      await logSecurityEvent(db, email, "register");
      const dup = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (dup.length > 0)
        throw new Error("Ya existe una cuenta con este correo. Inicia sesi\xF3n.");
      assertPasswordStrength(args.password, email);
      const [u] = await db.insert(users).values({
        name: args.name,
        email,
        passwordHash: await hashPassword(args.password),
        accountType: args.accountType,
        phone: args.phone,
        location: args.location,
        themePref: "light"
      }).returning();
      ctx.invalidateQueries();
      return { user: toUser(u) };
    }
  }),
  login: defineAction({
    description: "Signs in with email and password and returns the session user.",
    request: object({
      email: string2().trim().email().max(120),
      password: string2().min(1).max(72)
    }),
    response: object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db();
      await ensureSeed(db);
      const email = args.email.toLowerCase();
      const fails = await recentSecurityEvents(db, email, "login_fail", 15);
      if (fails >= 5) {
        throw new Error("Demasiados intentos fallidos. Por seguridad, espera 15 minutos antes de intentarlo de nuevo.");
      }
      const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
      const u = rows[0];
      if (u && u.accountType === "admin") {
        await burnPasswordCycle(args.password);
        await logSecurityEvent(db, email, "login_fail");
        throw new Error("La cuenta de administrador solo entra desde la ruta de administraci\xF3n (/admin) con el usuario del propietario.");
      }
      if (u && u.mustChangePassword) {
        await burnPasswordCycle(args.password);
        await logSecurityEvent(db, email, "login_fail");
        throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      }
      if (!u)
        await burnPasswordCycle(args.password);
      const matched = u ? await verifyPassword(args.password, u.passwordHash) : null;
      if (!u || !matched) {
        await logSecurityEvent(db, email, "login_fail");
        throw new Error("Correo o contrase\xF1a incorrectos.");
      }
      if (u.accountType === "admin" && args.password === "kyva1234") {
        await db.update(users).set({ passwordHash: LOCKED_PASSWORD_HASH, mustChangePassword: true }).where(eq(users.id, u.id));
        await logSecurityEvent(db, email, "login_fail");
        throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      }
      if (u.status === "suspended")
        throw new Error("Esta cuenta est\xE1 suspendida. Contacta a soporte KYVA.");
      await logSecurityEvent(db, email, "login_ok");
      if (matched === "legacy" || matched === "v2") {
        await db.update(users).set({ passwordHash: await hashPassword(args.password) }).where(eq(users.id, u.id));
      }
      return { user: toUser(u) };
    }
  }),
  adminAuthStatus: defineAction({
    description: "Reports the administrator door state for the /admin route: the owner's unique username and whether the account still awaits its one-time activation.",
    request: object({}),
    response: object({ username: string2(), activationRequired: boolean2() }),
    async handler(ctx) {
      const db = ctx.db();
      await ensureSeed(db);
      const rows = await db.select().from(users).where(eq(users.accountType, "admin")).limit(1);
      return { username: ADMIN_USERNAME, activationRequired: !!rows[0]?.mustChangePassword };
    }
  }),
  adminActivate: defineAction({
    description: "One-time activation of the KYVA ADMIN account from the /admin route: the owner presents his private activation code (only its SHA-256 hash is stored; the code is consumed on use) and sets his own strong password. Works only while the account has no password yet; afterwards it can never be used again.",
    request: object({
      code: string2().trim().min(8).max(80),
      newPassword: string2().min(12).max(72)
    }),
    response: object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db();
      await ensureSeed(db);
      await enforceRateLimit(db, "platform:admin_activation", "admin_activation", 5, 60);
      const rows = await db.select().from(users).where(eq(users.accountType, "admin")).limit(1);
      const u = rows[0];
      if (!u || !u.mustChangePassword) {
        throw new Error("La cuenta de administrador ya est\xE1 activada. Entra con tu usuario y tu contrase\xF1a.");
      }
      const storedHash = await getSetting(db, "admin_activation_code_hash");
      if (!storedHash) {
        throw new Error("No hay un c\xF3digo de activaci\xF3n vigente para esta cuenta. Pide uno nuevo al equipo de KYVA.");
      }
      const presented = await sha256Hex(args.code.replace(/\s+/g, "").toUpperCase());
      if (presented !== storedHash) {
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error("C\xF3digo de activaci\xF3n incorrecto. Revisa el c\xF3digo que se te entreg\xF3 en privado.");
      }
      assertPasswordStrength(args.newPassword, u.email);
      const [updated] = await db.update(users).set({ passwordHash: await hashPassword(args.newPassword), mustChangePassword: false }).where(eq(users.id, u.id)).returning();
      await setSetting(db, "admin_activation_code_hash", "");
      await logSecurityEvent(db, u.email, "login_ok");
      ctx.invalidateQueries();
      return { user: toUser(updated) };
    }
  }),
  adminLogin: defineAction({
    description: "Administrator sign-in for the /admin route: only the owner's unique username (dilan.admin) on the admin account, with the same brute-force lockout as the public login. The public email login refuses admin accounts, so this is the only door.",
    request: object({
      username: string2().trim().max(60),
      password: string2().min(1).max(72)
    }),
    response: object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db();
      await ensureSeed(db);
      const username = args.username.toLowerCase();
      const rows = await db.select().from(users).where(eq(users.username, username)).limit(1);
      const u = rows[0];
      if (!u || u.accountType !== "admin" || username !== ADMIN_USERNAME) {
        await burnPasswordCycle(args.password);
        throw new Error("Usuario o contrase\xF1a incorrectos.");
      }
      const fails = await recentSecurityEvents(db, u.email, "login_fail", 15);
      if (fails >= 5) {
        throw new Error("Demasiados intentos fallidos. Por seguridad, espera 15 minutos antes de intentarlo de nuevo.");
      }
      if (u.mustChangePassword) {
        await burnPasswordCycle(args.password);
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      }
      const matched = await verifyPassword(args.password, u.passwordHash);
      if (!matched) {
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error("Usuario o contrase\xF1a incorrectos.");
      }
      await logSecurityEvent(db, u.email, "login_ok");
      if (matched === "legacy" || matched === "v2") {
        await db.update(users).set({ passwordHash: await hashPassword(args.password) }).where(eq(users.id, u.id));
      }
      return { user: toUser(u) };
    }
  }),
  getSession: defineAction({
    description: "Returns the signed-in user's account, professional profile, subscriptions and unread counters.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      user: userShape,
      profile: profileShape.nullable(),
      subscriptions: array(subscriptionShape),
      unreadNotifications: number2(),
      unreadMessages: number2()
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(users).where(eq(users.id, args.userId)).limit(1);
      const u = rows[0];
      if (!u)
        throw new Error("La sesi\xF3n ya no es v\xE1lida. Inicia sesi\xF3n de nuevo.");
      if (u.status === "suspended")
        throw new Error("Esta cuenta est\xE1 suspendida. Contacta a soporte KYVA.");
      if (u.mustChangePassword)
        throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      const profRows = await db.select().from(profiles).where(eq(profiles.userId, u.id)).limit(1);
      const profile = profRows[0] ? await toProfile(db, profRows[0], ctx) : null;
      const subs = await db.select().from(subscriptions).where(eq(subscriptions.userId, u.id)).orderBy(desc(subscriptions.id));
      const notifs = await db.select().from(notifications).where(and(eq(notifications.userId, u.id), eq(notifications.read, false)));
      const convs = await db.select().from(conversations).where(or(eq(conversations.clientId, u.id), eq(conversations.professionalId, u.id)));
      let unreadMessages = 0;
      if (convs.length > 0) {
        const msgs = await db.select().from(messages).where(inArray(messages.conversationId, convs.map((c) => c.id)));
        unreadMessages = msgs.filter((m) => m.senderId !== u.id && m.readAt === null).length;
      }
      return {
        user: toUser(u, await blobUrl(ctx, u.avatarBlobKey)),
        profile,
        subscriptions: subs.map(toSub),
        unreadNotifications: notifs.length,
        unreadMessages
      };
    }
  }),
  updateAccount: defineAction({
    description: "Updates the account holder's name, phone and location.",
    request: object({
      userId: number2().int().positive(),
      name: string2().trim().min(2).max(80),
      phone: string2().trim().max(20),
      location: string2().trim().max(120)
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      await db.update(users).set({ name: args.name, phone: args.phone, location: args.location }).where(eq(users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  savePreferences: defineAction({
    description: "Saves the user's appearance (auto/light/dark) and language (es/en) preferences so they sync across devices.",
    request: object({
      userId: number2().int().positive(),
      themePref: _enum(["auto", "light", "dark"]),
      langPref: _enum(["es", "en"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      await db.update(users).set({ themePref: args.themePref, langPref: args.langPref }).where(eq(users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  changePassword: defineAction({
    description: "Changes the signed-in account's password: verifies the current password, enforces the full composition policy (lowercase, uppercase, number, symbol, minimum length and the breach blocklist) and stores a fresh v3 PBKDF2 hash.",
    request: object({
      userId: number2().int().positive(),
      currentPassword: string2().min(1).max(72),
      newPassword: string2().min(8).max(72)
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "change_password", 10, 60);
      const rows = await db.select().from(users).where(eq(users.id, args.userId)).limit(1);
      const u = rows[0];
      if (!u)
        throw new Error("La cuenta ya no existe. Inicia sesi\xF3n de nuevo.");
      if (u.mustChangePassword)
        throw new Error(ADMIN_SETUP_REQUIRED_MSG);
      const matched = await verifyPassword(args.currentPassword, u.passwordHash);
      if (!matched) {
        await logSecurityEvent(db, u.email, "login_fail");
        throw new Error("Tu contrase\xF1a actual no es correcta.");
      }
      if (args.newPassword === args.currentPassword) {
        throw new Error("La contrase\xF1a nueva debe ser distinta de la actual.");
      }
      assertPasswordStrength(args.newPassword, u.email);
      await db.update(users).set({ passwordHash: await hashPassword(args.newPassword) }).where(eq(users.id, u.id));
      await notify(db, u.id, "security", "La contrase\xF1a de tu cuenta KYVA se cambi\xF3 correctamente.");
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  chatKeyStatus: defineAction({
    description: "Returns the account's published KYVA CONNECT end-to-end-encryption public key (empty until the user's device publishes one). Only the public key ever reaches the server.",
    request: object({ userId: number2().int().positive() }),
    response: object({ publicKey: string2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(users).where(eq(users.id, args.userId)).limit(1);
      return { publicKey: rows[0]?.chatPublicKey ?? "" };
    }
  }),
  publishChatKey: defineAction({
    description: "Publishes the account's KYVA CONNECT E2EE public key (ECDH P-256 JWK) so conversation partners can derive the shared encryption key on their own devices. The private key is generated and stored only in the user's browser and is never sent.",
    request: object({
      userId: number2().int().positive(),
      publicKey: string2().trim().min(10).max(4096)
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      let parsed;
      try {
        parsed = JSON.parse(args.publicKey);
      } catch {
        throw new Error("Clave p\xFAblica no v\xE1lida.");
      }
      if (parsed.kty !== "EC" || parsed.crv !== "P-256") {
        throw new Error("Clave p\xFAblica no v\xE1lida.");
      }
      await db.update(users).set({ chatPublicKey: args.publicKey }).where(eq(users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  verifyContact: defineAction({
    description: "Marks the account email or phone as verified (KYVA VERIFIED basic checks).",
    request: object({
      userId: number2().int().positive(),
      kind: _enum(["email", "phone"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      await db.update(users).set(args.kind === "email" ? { emailVerified: true } : { phoneVerified: true }).where(eq(users.id, args.userId));
      await notify(db, args.userId, "verification", args.kind === "email" ? "Tu correo qued\xF3 verificado." : "Tu tel\xE9fono qued\xF3 verificado.");
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  saveProfile: defineAction({
    description: "Creates or updates the signed-in user's professional profile (KYVA PROFESSIONAL).",
    request: object({
      userId: number2().int().positive(),
      businessName: string2().trim().max(100),
      headline: string2().trim().min(5).max(140),
      category: string2().trim().min(2).max(60),
      specialties: string2().trim().max(300),
      bio: string2().trim().max(1200),
      location: string2().trim().max(120),
      modality: _enum(["presencial", "remoto", "ambos"]),
      priceFrom: number2().int().min(0).max(1e7),
      yearsExperience: number2().int().min(0).max(70),
      availableToday: boolean2(),
      availabilityStatus: _enum(["disponible", "ocupado", "no_disponible", "pronto"]).default("disponible"),
      responseTime: string2().trim().max(40).default(""),
      socialLinks: string2().trim().max(300)
    }),
    response: object({ profileId: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      const ownerRows = await db.select().from(users).where(eq(users.id, args.userId)).limit(1);
      if (ownerRows[0]?.accountType === "company" && !args.businessName.trim()) {
        throw new Error("Las cuentas de empresa deben indicar el nombre de la empresa: es el nombre que ver\xE1n los clientes en el marketplace.");
      }
      const values = {
        businessName: args.businessName,
        headline: args.headline,
        category: args.category,
        specialties: args.specialties,
        bio: args.bio,
        location: args.location,
        modality: args.modality,
        priceFrom: args.priceFrom,
        yearsExperience: args.yearsExperience,
        availableToday: args.availableToday,
        availabilityStatus: args.availabilityStatus,
        responseTime: args.responseTime,
        socialLinks: args.socialLinks
      };
      const existing = await db.select().from(profiles).where(eq(profiles.userId, args.userId)).limit(1);
      let id;
      if (existing[0]) {
        await db.update(profiles).set(values).where(eq(profiles.id, existing[0].id));
        id = existing[0].id;
      } else {
        const [p] = await db.insert(profiles).values({ userId: args.userId, ...values }).returning({ id: profiles.id });
        id = p.id;
      }
      ctx.invalidateQueries();
      return { profileId: id };
    }
  }),
  uploadAvatar: defineAction({
    description: "Uploads the user's profile photo (JPG/PNG/WebP, max ~4 MB) to owned storage and sets it as their avatar everywhere.",
    request: object({
      userId: number2().int().positive(),
      dataBase64: string2().min(100).max(6000000),
      mimeType: string2().max(40)
    }),
    response: object({ avatarUrl: string2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      const bytes = decodeImageUpload(args.dataBase64, args.mimeType);
      const key = `avatars/user-${args.userId}-${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await db.update(users).set({ avatarBlobKey: key }).where(eq(users.id, args.userId));
      ctx.invalidateQueries();
      return { avatarUrl: await blobUrl(ctx, key) };
    }
  }),
  uploadBanner: defineAction({
    description: "Uploads the professional profile banner (JPG/PNG/WebP, max ~6 MB) shown as the public profile cover.",
    request: object({
      userId: number2().int().positive(),
      dataBase64: string2().min(100).max(8000000),
      mimeType: string2().max(40)
    }),
    response: object({ bannerUrl: string2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const profRows = await db.select().from(profiles).where(eq(profiles.userId, args.userId)).limit(1);
      const prof = profRows[0];
      if (!prof)
        throw new Error("Primero crea tu perfil profesional.");
      await assertAccountActive(db, args.userId);
      const bytes = decodeImageUpload(args.dataBase64, args.mimeType);
      const key = `banners/profile-${prof.id}-${Date.now()}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      await db.update(profiles).set({ bannerBlobKey: key }).where(eq(profiles.id, prof.id));
      ctx.invalidateQueries();
      return { bannerUrl: await blobUrl(ctx, key) };
    }
  }),
  seedShowcaseProfiles: defineAction({
    description: "Publishes the three owner-named showcase professionals (Denisse Figueroa D\xEDaz \u2014 psicolog\xEDa, Araceli Mart\xEDnez \u2014 abogada, N\xE9stor Dilan Dur\xE1n Mart\xEDnez \u2014 dise\xF1o y desarrollo) into the persistent database if they are not there yet. Idempotent: it never duplicates or overwrites existing rows.",
    request: object({}),
    response: object({ ok: literal(true), created: number2(), present: number2() }),
    async handler(ctx) {
      const db = ctx.db();
      await ensureSeed(db);
      const r = await ensureShowcaseProfiles(db);
      ctx.invalidateQueries();
      return { ok: true, created: r.created, present: r.present };
    }
  }),
  googleAuthStatus: defineAction({
    description: "Reports whether Google sign-in is configured. It turns on when the owner saves his Google Cloud OAuth client (id + secret) in KYVA ADMIN; KYVA never fabricates Google credentials.",
    request: object({}),
    response: object({ configured: boolean2(), provider: string2() }),
    async handler(ctx) {
      const db = ctx.db();
      const g = await googleClient(db);
      return { configured: g.configured, provider: "Google" };
    }
  }),
  googleAuthStart: defineAction({
    description: "Starts Google sign-in: returns Google's OAuth consent URL with a one-time CSRF state, or configured=false until the owner saves his Google Cloud client in KYVA ADMIN.",
    request: object({
      redirectUri: string2().trim().url().max(500)
    }),
    response: object({ configured: boolean2(), url: string2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const g = await googleClient(db);
      if (!g.configured)
        return { configured: false, url: "" };
      await enforceRateLimit(db, "platform:google_auth_start", "google_auth_start", 120, 60);
      const state = randomToken(24);
      await setSetting(db, "google_oauth_state", state);
      await setSetting(db, "google_oauth_state_at", String(Date.now()));
      const params = new URLSearchParams({
        client_id: g.clientId,
        redirect_uri: args.redirectUri,
        response_type: "code",
        scope: "openid email profile",
        state,
        access_type: "online",
        prompt: "select_account"
      });
      return { configured: true, url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` };
    }
  }),
  googleAuthCallback: defineAction({
    description: "Completes Google sign-in: validates the one-time state, exchanges the authorization code with Google, reads the Google-verified identity and signs the person in, creating their KYVA account (client) on first use.",
    request: object({
      code: string2().trim().min(10).max(2000),
      state: string2().trim().min(10).max(200),
      redirectUri: string2().trim().url().max(500)
    }),
    response: object({ user: userShape }),
    async handler(ctx, args) {
      const db = ctx.db();
      await ensureSeed(db);
      const g = await googleClient(db);
      if (!g.configured)
        throw new Error("El acceso con Google a\xFAn no est\xE1 configurado por el propietario.");
      const expectedState = await getSetting(db, "google_oauth_state");
      const stateAt = Number(await getSetting(db, "google_oauth_state_at") || 0);
      await setSetting(db, "google_oauth_state", "");
      await setSetting(db, "google_oauth_state_at", "0");
      if (!expectedState || expectedState !== args.state || Date.now() - stateAt > 10 * 60000) {
        throw new Error("La sesi\xF3n de Google expir\xF3 o no es v\xE1lida. Int\xE9ntalo de nuevo.");
      }
      await enforceRateLimit(db, "platform:google_auth_callback", "google_auth_callback", 120, 60);
      let tokenJson;
      try {
        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code: args.code,
            client_id: g.clientId,
            client_secret: g.clientSecret,
            redirect_uri: args.redirectUri,
            grant_type: "authorization_code"
          }).toString()
        });
        tokenJson = await tokenRes.json();
      } catch {
        throw new Error("No se pudo contactar a Google. Int\xE9ntalo de nuevo en un momento.");
      }
      if (!tokenJson.access_token)
        throw new Error("Google no autoriz\xF3 el acceso. Int\xE9ntalo de nuevo.");
      let info;
      try {
        const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` }
        });
        info = await infoRes.json();
      } catch {
        throw new Error("No se pudo verificar tu identidad con Google. Int\xE9ntalo de nuevo.");
      }
      const email = (info.email ?? "").trim().toLowerCase();
      if (!email || info.email_verified !== true) {
        throw new Error("Tu cuenta de Google no tiene un correo verificado. Usa otro m\xE9todo de acceso.");
      }
      const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
      let u = rows[0];
      if (u) {
        if (u.mustChangePassword)
          throw new Error(ADMIN_SETUP_REQUIRED_MSG);
        if (u.status === "suspended")
          throw new Error("Esta cuenta est\xE1 suspendida. Contacta a soporte KYVA.");
        if (!u.emailVerified) {
          await db.update(users).set({ emailVerified: true }).where(eq(users.id, u.id));
          u = { ...u, emailVerified: true };
        }
      } else {
        const [created] = await db.insert(users).values({
          name: (info.name ?? "").trim().slice(0, 80) || email.split("@")[0],
          email,
          passwordHash: await hashPassword(randomToken(24)),
          accountType: "client",
          emailVerified: true,
          themePref: "light"
        }).returning();
        u = created;
      }
      await logSecurityEvent(db, email, "login_ok");
      ctx.invalidateQueries();
      return { user: toUser(u) };
    }
  }),
  adminGetGoogleAuth: defineAction({
    description: "Admin reads the Google sign-in configuration state: whether it is on and which client id is saved. The client secret is never returned.",
    request: object({ adminId: number2().int().positive() }),
    response: object({ configured: boolean2(), clientId: string2(), secretSet: boolean2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const g = await googleClient(db);
      return { configured: g.configured, clientId: g.clientId, secretSet: g.clientSecret !== "" };
    }
  }),
  adminSetGoogleAuth: defineAction({
    description: "Admin saves (or clears, with empty fields) the owner's Google Cloud OAuth client id + secret, turning Google sign-in on or off. The secret is stored write-only and never returned by any action.",
    request: object({
      adminId: number2().int().positive(),
      clientId: string2().trim().max(200),
      clientSecret: string2().trim().max(200)
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      await enforceRateLimit(db, `user:${args.adminId}`, "admin_google_auth", 10, 60);
      if (args.clientId === "" && args.clientSecret === "") {
        await setSetting(db, "google_client_id", "");
        await setSetting(db, "google_client_secret", "");
        ctx.invalidateQueries();
        return { ok: true };
      }
      if (!args.clientId.endsWith(".apps.googleusercontent.com")) {
        throw new Error("Ese Client ID no parece de Google Cloud: debe terminar en .apps.googleusercontent.com.");
      }
      if (args.clientSecret.length < 10) {
        throw new Error("El Client Secret parece incompleto. Copia el valor completo desde Google Cloud.");
      }
      await setSetting(db, "google_client_id", args.clientId);
      await setSetting(db, "google_client_secret", args.clientSecret);
      await notify(db, args.adminId, "security", "El inicio de sesi\xF3n con Google qued\xF3 configurado y activo en KYVA.");
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  searchProfessionals: defineAction({
    description: "Searches the marketplace: filters professionals by text, category, location, modality, price and availability.",
    request: object({
      query: string2().trim().max(120).default(""),
      category: string2().trim().max(60).default(""),
      location: string2().trim().max(120).default(""),
      modality: _enum(["", "presencial", "remoto", "ambos"]).default(""),
      maxPrice: number2().int().min(0).max(1e7).default(0),
      availableOnly: boolean2().default(false),
      verifiedOnly: boolean2().default(false),
      sort: _enum(["relevance", "price_asc", "price_desc", "rating", "experience"]).default("relevance")
    }),
    response: object({ professionals: array(profileShape) }),
    async handler(ctx, args) {
      const db = ctx.db();
      await ensureSeed(db);
      const rows = await db.select().from(profiles);
      const userRows = await db.select().from(users);
      const nameOfUser = new Map(userRows.map((u) => [u.id, u.name]));
      const q = args.query.trim();
      const loc = normalizeText(args.location);
      const filtered = rows.filter((p) => {
        if (args.category && p.category !== args.category)
          return false;
        if (args.modality && p.modality !== args.modality && p.modality !== "ambos")
          return false;
        if (args.maxPrice > 0 && p.priceFrom > args.maxPrice)
          return false;
        if (args.availableOnly && p.availabilityStatus !== "disponible")
          return false;
        if (args.verifiedOnly && !p.identityVerified)
          return false;
        if (loc && !normalizeText(p.location).includes(loc))
          return false;
        if (q) {
          const hay = `${nameOfUser.get(p.userId) ?? ""} ${p.businessName} ${p.headline} ${p.category} ${p.specialties} ${p.location}`;
          if (!textMatches(hay, q))
            return false;
        }
        return true;
      });
      const profiles2 = await Promise.all(filtered.map((p) => toProfile(db, p, ctx)));
      profiles2.sort((a, b) => {
        switch (args.sort) {
          case "price_asc":
            return a.priceFrom - b.priceFrom;
          case "price_desc":
            return b.priceFrom - a.priceFrom;
          case "rating":
            return (b.rating ?? -1) - (a.rating ?? -1);
          case "experience":
            return b.yearsExperience - a.yearsExperience;
          default:
            return Number(b.identityVerified) - Number(a.identityVerified) || (b.rating ?? 0) - (a.rating ?? 0);
        }
      });
      return { professionals: profiles2 };
    }
  }),
  getProfessional: defineAction({
    description: "Returns one professional's full public profile: services, reviews and verification badges.",
    request: object({
      profileId: number2().int().positive(),
      viewerId: number2().int().min(0).default(0)
    }),
    response: object({
      profile: profileShape,
      services: array(serviceShape),
      reviews: array(object({
        id: number2(),
        clientName: string2(),
        quality: number2(),
        communication: number2(),
        professionalism: number2(),
        punctuality: number2(),
        comment: string2(),
        response: string2(),
        createdAt: string2()
      })),
      isFavorite: boolean2()
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(profiles).where(eq(profiles.id, args.profileId)).limit(1);
      const p = rows[0];
      if (!p)
        throw new Error("Este perfil ya no est\xE1 disponible.");
      if (args.viewerId !== p.userId) {
        await db.insert(profileViews).values({
          profileId: p.id,
          viewerId: args.viewerId > 0 ? args.viewerId : null
        });
      }
      const profile = await toProfile(db, p, ctx);
      const svcs = await db.select().from(services).where(and(eq(services.profileId, p.id), eq(services.active, true))).orderBy(desc(services.id));
      const revRows = await db.select().from(reviews).where(eq(reviews.professionalId, p.userId)).orderBy(desc(reviews.id));
      const reviews2 = await Promise.all(revRows.map(async (r) => {
        const c = await db.select().from(users).where(eq(users.id, r.clientId)).limit(1);
        return {
          id: r.id,
          clientName: c[0]?.name ?? "",
          quality: r.quality,
          communication: r.communication,
          professionalism: r.professionalism,
          punctuality: r.punctuality,
          comment: r.comment,
          response: r.response,
          createdAt: r.createdAt.toISOString()
        };
      }));
      let isFavorite = false;
      if (args.viewerId > 0) {
        const fav = await db.select().from(favorites).where(and(eq(favorites.userId, args.viewerId), eq(favorites.profileId, p.id))).limit(1);
        isFavorite = fav.length > 0;
      }
      return {
        profile,
        services: svcs.map((s) => ({
          id: s.id,
          profileId: s.profileId,
          title: s.title,
          description: s.description,
          price: s.price,
          deliveryTime: s.deliveryTime,
          active: s.active
        })),
        reviews: reviews2,
        isFavorite
      };
    }
  }),
  toggleFavorite: defineAction({
    description: "Saves or removes a professional profile from the user's favorites.",
    request: object({
      userId: number2().int().positive(),
      profileId: number2().int().positive()
    }),
    response: object({ isFavorite: boolean2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const existing = await db.select().from(favorites).where(and(eq(favorites.userId, args.userId), eq(favorites.profileId, args.profileId))).limit(1);
      if (existing[0]) {
        await db.delete(favorites).where(eq(favorites.id, existing[0].id));
        ctx.invalidateQueries();
        return { isFavorite: false };
      }
      await db.insert(favorites).values({ userId: args.userId, profileId: args.profileId });
      ctx.invalidateQueries();
      return { isFavorite: true };
    }
  }),
  listFavorites: defineAction({
    description: "Lists the user's saved favorite professionals.",
    request: object({ userId: number2().int().positive() }),
    response: object({ professionals: array(profileShape) }),
    async handler(ctx, args) {
      const db = ctx.db();
      const favs = await db.select().from(favorites).where(eq(favorites.userId, args.userId)).orderBy(desc(favorites.id));
      const out = [];
      for (const f of favs) {
        const rows = await db.select().from(profiles).where(eq(profiles.id, f.profileId)).limit(1);
        if (rows[0])
          out.push(await toProfile(db, rows[0], ctx));
      }
      return { professionals: out };
    }
  }),
  createService: defineAction({
    description: "Publishes a new service on the professional's profile.",
    request: object({
      userId: number2().int().positive(),
      title: string2().trim().min(5).max(140),
      description: string2().trim().max(800),
      price: number2().int().min(0).max(1e7),
      deliveryTime: string2().trim().max(80)
    }),
    response: object({ id: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const prof = await db.select().from(profiles).where(eq(profiles.userId, args.userId)).limit(1);
      if (!prof[0])
        throw new Error("Primero crea tu perfil profesional.");
      await assertAccountActive(db, args.userId);
      const [s] = await db.insert(services).values({ profileId: prof[0].id, title: args.title, description: args.description, price: args.price, deliveryTime: args.deliveryTime }).returning({ id: services.id });
      ctx.invalidateQueries();
      return { id: s.id };
    }
  }),
  setServiceActive: defineAction({
    description: "Activates or pauses one of the professional's own services.",
    request: object({
      userId: number2().int().positive(),
      serviceId: number2().int().positive(),
      active: boolean2()
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const prof = await db.select().from(profiles).where(eq(profiles.userId, args.userId)).limit(1);
      const svc = await db.select().from(services).where(eq(services.id, args.serviceId)).limit(1);
      if (!prof[0] || !svc[0] || svc[0].profileId !== prof[0].id)
        throw new Error("Servicio no encontrado.");
      await assertAccountActive(db, args.userId);
      await db.update(services).set({ active: args.active }).where(eq(services.id, args.serviceId));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  myServices: defineAction({
    description: "Lists all services (active and paused) on the professional's own profile.",
    request: object({ userId: number2().int().positive() }),
    response: object({ services: array(serviceShape) }),
    async handler(ctx, args) {
      const db = ctx.db();
      const prof = await db.select().from(profiles).where(eq(profiles.userId, args.userId)).limit(1);
      if (!prof[0])
        return { services: [] };
      const rows = await db.select().from(services).where(eq(services.profileId, prof[0].id)).orderBy(desc(services.id));
      return {
        services: rows.map((s) => ({
          id: s.id,
          profileId: s.profileId,
          title: s.title,
          description: s.description,
          price: s.price,
          deliveryTime: s.deliveryTime,
          active: s.active
        }))
      };
    }
  }),
  createRequest: defineAction({
    description: "Publishes a free service request (demanda) to the KYVA marketplace.",
    request: object({
      clientId: number2().int().positive(),
      title: string2().trim().min(10).max(160),
      category: string2().trim().min(2).max(60),
      specialty: string2().trim().max(80).default(""),
      description: string2().trim().min(20).max(2000),
      budget: number2().int().min(0).max(1e8).default(0),
      location: string2().trim().max(120).default(""),
      modality: _enum(["presencial", "remoto", "ambos"]).default("ambos"),
      urgency: _enum(["baja", "media", "alta"]).default("media"),
      desiredDate: string2().trim().max(20).default("")
    }),
    response: object({ id: number2(), matchedProfessionals: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "create_request", 10, 60);
      const [r] = await db.insert(requests).values({
        clientId: args.clientId,
        title: args.title,
        category: args.category,
        specialty: args.specialty,
        description: args.description,
        budget: args.budget,
        location: args.location,
        modality: args.modality,
        urgency: args.urgency,
        desiredDate: args.desiredDate
      }).returning({ id: requests.id });
      const matches = await db.select().from(profiles).where(eq(profiles.category, args.category));
      for (const m of matches) {
        if (m.userId !== args.clientId) {
          await notify(db, m.userId, "request_match", `Nueva solicitud en ${args.category}: \u201C${args.title}\u201D.`);
        }
      }
      ctx.invalidateQueries();
      return { id: r.id, matchedProfessionals: matches.length };
    }
  }),
  listRequests: defineAction({
    description: "Lists open marketplace requests, optionally filtered by category, text or modality (opportunities for professionals).",
    request: object({
      category: string2().trim().max(60).default(""),
      query: string2().trim().max(120).default(""),
      modality: _enum(["", "presencial", "remoto", "ambos"]).default("")
    }),
    response: object({ requests: array(requestShape) }),
    async handler(ctx, args) {
      const db = ctx.db();
      await ensureSeed(db);
      const rows = await db.select().from(requests).where(eq(requests.status, "open")).orderBy(desc(requests.id));
      const q = args.query.trim();
      const filtered = rows.filter((r) => {
        if (args.category && r.category !== args.category)
          return false;
        if (args.modality && r.modality !== args.modality && r.modality !== "ambos")
          return false;
        if (q && !textMatches(`${r.title} ${r.description} ${r.specialty} ${r.location}`, q))
          return false;
        return true;
      });
      return { requests: await Promise.all(filtered.map((r) => toRequest(db, r))) };
    }
  }),
  myRequests: defineAction({
    description: "Lists the client's own published requests with their status.",
    request: object({ userId: number2().int().positive() }),
    response: object({ requests: array(requestShape) }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(requests).where(eq(requests.clientId, args.userId)).orderBy(desc(requests.id));
      return { requests: await Promise.all(rows.map((r) => toRequest(db, r))) };
    }
  }),
  setRequestStatus: defineAction({
    description: "Closes or reopens one of the client's own requests.",
    request: object({
      userId: number2().int().positive(),
      requestId: number2().int().positive(),
      status: _enum(["open", "closed"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(requests).where(eq(requests.id, args.requestId)).limit(1);
      if (!rows[0] || rows[0].clientId !== args.userId)
        throw new Error("Solicitud no encontrada.");
      await assertAccountActive(db, args.userId);
      await db.update(requests).set({ status: args.status }).where(eq(requests.id, args.requestId));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  getRequest: defineAction({
    description: "Returns one request with all its proposals (for the owner) or the viewer's own proposal.",
    request: object({
      requestId: number2().int().positive(),
      viewerId: number2().int().min(0).default(0)
    }),
    response: object({
      request: requestShape,
      proposals: array(proposalShape),
      myProposal: proposalShape.nullable()
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(requests).where(eq(requests.id, args.requestId)).limit(1);
      if (!rows[0])
        throw new Error("Esta solicitud ya no est\xE1 disponible.");
      const request = await toRequest(db, rows[0]);
      const propRows = await db.select().from(proposals).where(eq(proposals.requestId, args.requestId)).orderBy(desc(proposals.id));
      const all = await Promise.all(propRows.map((p) => toProposal(db, p)));
      const isOwner = args.viewerId === request.clientId;
      const mine = all.find((p) => p.professionalId === args.viewerId) ?? null;
      return {
        request,
        proposals: isOwner ? all : [],
        myProposal: mine
      };
    }
  }),
  sendProposal: defineAction({
    description: "Sends a priced proposal (cotizaci\xF3n) from a professional to a client's request. Requires KYVA PROFESSIONAL.",
    request: object({
      professionalId: number2().int().positive(),
      requestId: number2().int().positive(),
      serviceName: string2().trim().min(3).max(140),
      description: string2().trim().max(1000).default(""),
      scope: string2().trim().min(10).max(1500),
      price: number2().int().min(1).max(1e8),
      deliveryTime: string2().trim().max(80).default(""),
      deliverables: string2().trim().max(500).default(""),
      terms: string2().trim().max(500).default("")
    }),
    response: object({ id: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.professionalId);
      await enforceRateLimit(db, `user:${args.professionalId}`, "send_proposal", 20, 60);
      const sub = await activeSub(db, args.professionalId, "professional");
      if (!sub)
        throw new Error("Necesitas KYVA PROFESSIONAL activo para enviar propuestas.");
      const reqRows = await db.select().from(requests).where(eq(requests.id, args.requestId)).limit(1);
      const req = reqRows[0];
      if (!req || req.status !== "open")
        throw new Error("Esta solicitud ya no acepta propuestas.");
      if (req.clientId === args.professionalId)
        throw new Error("No puedes enviar una propuesta a tu propia solicitud.");
      const dup = await db.select().from(proposals).where(and(eq(proposals.requestId, args.requestId), eq(proposals.professionalId, args.professionalId))).limit(1);
      if (dup.length > 0)
        throw new Error("Ya enviaste una propuesta a esta solicitud.");
      const [p] = await db.insert(proposals).values({
        requestId: args.requestId,
        professionalId: args.professionalId,
        serviceName: args.serviceName,
        description: args.description,
        scope: args.scope,
        price: args.price,
        deliveryTime: args.deliveryTime,
        deliverables: args.deliverables,
        terms: args.terms
      }).returning({ id: proposals.id });
      await notify(db, req.clientId, "proposal", `Recibiste una propuesta de $${args.price.toLocaleString("es-MX")} MXN para \u201C${req.title}\u201D.`);
      ctx.invalidateQueries();
      return { id: p.id };
    }
  }),
  myProposals: defineAction({
    description: "Lists proposals the professional has sent, with the request title and status.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      proposals: array(proposalShape.extend({ requestTitle: string2(), requestStatus: string2() }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(proposals).where(eq(proposals.professionalId, args.userId)).orderBy(desc(proposals.id));
      const out = [];
      for (const p of rows) {
        const base = await toProposal(db, p);
        const req = await db.select().from(requests).where(eq(requests.id, p.requestId)).limit(1);
        out.push({ ...base, requestTitle: req[0]?.title ?? "", requestStatus: req[0]?.status ?? "" });
      }
      return { proposals: out };
    }
  }),
  respondProposal: defineAction({
    description: "Client accepts, rejects or requests changes on a proposal. Accepting creates the contract and the KYVA CONNECT conversation.",
    request: object({
      userId: number2().int().positive(),
      proposalId: number2().int().positive(),
      action: _enum(["accept", "reject", "changes"])
    }),
    response: object({ contractId: number2().nullable(), conversationId: number2().nullable() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(proposals).where(eq(proposals.id, args.proposalId)).limit(1);
      const prop = rows[0];
      if (!prop)
        throw new Error("Propuesta no encontrada.");
      await assertAccountActive(db, args.userId);
      const reqRows = await db.select().from(requests).where(eq(requests.id, prop.requestId)).limit(1);
      const req = reqRows[0];
      if (!req || req.clientId !== args.userId)
        throw new Error("Solo el cliente due\xF1o de la solicitud puede responder.");
      if (prop.status !== "sent" && prop.status !== "changes_requested")
        throw new Error("Esta propuesta ya fue respondida.");
      if (args.action === "reject") {
        await db.update(proposals).set({ status: "rejected" }).where(eq(proposals.id, prop.id));
        await notify(db, prop.professionalId, "proposal", `Tu propuesta para \u201C${req.title}\u201D fue rechazada.`);
        ctx.invalidateQueries();
        return { contractId: null, conversationId: null };
      }
      if (args.action === "changes") {
        await db.update(proposals).set({ status: "changes_requested" }).where(eq(proposals.id, prop.id));
        await notify(db, prop.professionalId, "proposal", `El cliente pidi\xF3 cambios en tu propuesta para \u201C${req.title}\u201D. Escr\xEDbele por KYVA CONNECT.`);
        ctx.invalidateQueries();
        return { contractId: null, conversationId: null };
      }
      await db.update(proposals).set({ status: "accepted" }).where(eq(proposals.id, prop.id));
      await db.update(requests).set({ status: "in_progress" }).where(eq(requests.id, req.id));
      const [contract] = await db.insert(contracts).values({
        proposalId: prop.id,
        clientId: req.clientId,
        professionalId: prop.professionalId,
        title: prop.serviceName,
        scope: prop.scope,
        amount: prop.price,
        status: "pending_payment"
      }).returning({ id: contracts.id });
      const [conv] = await db.insert(conversations).values({ clientId: req.clientId, professionalId: prop.professionalId, requestId: req.id, contractId: contract.id }).returning({ id: conversations.id });
      await notify(db, prop.professionalId, "contract", `Tu propuesta fue aceptada: se cre\xF3 la contrataci\xF3n \u201C${prop.serviceName}\u201D por $${prop.price.toLocaleString("es-MX")} MXN.`);
      ctx.invalidateQueries();
      return { contractId: contract.id, conversationId: conv.id };
    }
  }),
  hireService: defineAction({
    description: "Hires a published service directly: creates a pending-payment contract and a conversation with the professional.",
    request: object({
      clientId: number2().int().positive(),
      serviceId: number2().int().positive()
    }),
    response: object({ contractId: number2(), conversationId: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.clientId);
      const svc = await db.select().from(services).where(eq(services.id, args.serviceId)).limit(1);
      if (!svc[0] || !svc[0].active)
        throw new Error("Este servicio ya no est\xE1 disponible.");
      const prof = await db.select().from(profiles).where(eq(profiles.id, svc[0].profileId)).limit(1);
      if (!prof[0])
        throw new Error("Perfil no encontrado.");
      if (prof[0].userId === args.clientId)
        throw new Error("No puedes contratar tu propio servicio.");
      const [contract] = await db.insert(contracts).values({
        clientId: args.clientId,
        professionalId: prof[0].userId,
        title: svc[0].title,
        scope: svc[0].description,
        amount: svc[0].price,
        status: "pending_payment"
      }).returning({ id: contracts.id });
      const [conv] = await db.insert(conversations).values({ clientId: args.clientId, professionalId: prof[0].userId, contractId: contract.id }).returning({ id: conversations.id });
      await notify(db, prof[0].userId, "contract", `Nueva contrataci\xF3n directa: \u201C${svc[0].title}\u201D por $${svc[0].price.toLocaleString("es-MX")} MXN.`);
      ctx.invalidateQueries();
      return { contractId: contract.id, conversationId: conv.id };
    }
  }),
  startConversation: defineAction({
    description: "Opens (or reuses) a KYVA CONNECT conversation between a client and a professional.",
    request: object({
      clientId: number2().int().positive(),
      professionalId: number2().int().positive(),
      requestId: number2().int().min(0).default(0)
    }),
    response: object({ conversationId: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      if (args.clientId === args.professionalId)
        throw new Error("No puedes iniciar una conversaci\xF3n contigo mismo.");
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "start_conversation", 30, 60);
      const existing = await db.select().from(conversations).where(and(eq(conversations.clientId, args.clientId), eq(conversations.professionalId, args.professionalId))).orderBy(desc(conversations.id));
      const match = existing.find((c) => args.requestId > 0 ? c.requestId === args.requestId : c.requestId === null) ?? existing[0];
      if (match)
        return { conversationId: match.id };
      const [conv] = await db.insert(conversations).values({
        clientId: args.clientId,
        professionalId: args.professionalId,
        requestId: args.requestId > 0 ? args.requestId : null
      }).returning({ id: conversations.id });
      ctx.invalidateQueries();
      return { conversationId: conv.id };
    }
  }),
  listConversations: defineAction({
    description: "Lists the user's KYVA CONNECT conversations with the other party, last message and unread count.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      conversations: array(object({
        id: number2(),
        otherId: number2(),
        otherName: string2(),
        otherAvatarUrl: string2(),
        otherHeadline: string2(),
        lastMessage: string2(),
        lastEncrypted: boolean2(),
        lastAt: string2(),
        unread: number2(),
        contractId: number2().nullable()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const convs = await db.select().from(conversations).where(or(eq(conversations.clientId, args.userId), eq(conversations.professionalId, args.userId))).orderBy(desc(conversations.id));
      const out = [];
      for (const c of convs) {
        const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
        const other = await db.select().from(users).where(eq(users.id, otherId)).limit(1);
        const prof = await db.select().from(profiles).where(eq(profiles.userId, otherId)).limit(1);
        const msgs = await db.select().from(messages).where(eq(messages.conversationId, c.id)).orderBy(desc(messages.id));
        const last = msgs[0];
        out.push({
          id: c.id,
          otherId,
          otherName: other[0]?.name ?? "",
          otherAvatarUrl: other[0] ? await blobUrl(ctx, other[0].avatarBlobKey) : "",
          otherHeadline: prof[0]?.headline ?? "",
          lastMessage: last && !last.body.startsWith("e2ee1:") ? last.body : "",
          lastEncrypted: !!last && last.body.startsWith("e2ee1:"),
          lastAt: (last?.createdAt ?? c.createdAt).toISOString(),
          unread: msgs.filter((m) => m.senderId !== args.userId && m.readAt === null).length,
          contractId: c.contractId ?? null
        });
      }
      out.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
      return { conversations: out };
    }
  }),
  getMessages: defineAction({
    description: "Returns a conversation's messages and marks the other party's messages as read. Also reports whether the viewer may send (membership or paid contract).",
    request: object({
      conversationId: number2().int().positive(),
      userId: number2().int().positive()
    }),
    response: object({
      messages: array(object({
        id: number2(),
        senderId: number2(),
        body: string2(),
        mine: boolean2(),
        read: boolean2(),
        createdAt: string2()
      })),
      otherName: string2(),
      otherAvatarUrl: string2(),
      otherId: number2(),
      peerPublicKey: string2(),
      canSend: boolean2(),
      needsPlan: string2(),
      contractId: number2().nullable()
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const convs = await db.select().from(conversations).where(eq(conversations.id, args.conversationId)).limit(1);
      const conv = convs[0];
      if (!conv || conv.clientId !== args.userId && conv.professionalId !== args.userId) {
        throw new Error("Conversaci\xF3n no encontrada.");
      }
      const otherId = conv.clientId === args.userId ? conv.professionalId : conv.clientId;
      const other = await db.select().from(users).where(eq(users.id, otherId)).limit(1);
      const msgs = await db.select().from(messages).where(eq(messages.conversationId, conv.id)).orderBy(messages.id);
      for (const m of msgs) {
        if (m.senderId !== args.userId && m.readAt === null) {
          await db.update(messages).set({ readAt: new Date }).where(eq(messages.id, m.id));
        }
      }
      let canSend = false;
      let needsPlan = "";
      if (conv.contractId) {
        const pays = await db.select().from(payments).where(and(eq(payments.contractId, conv.contractId), eq(payments.status, "confirmed_test")));
        canSend = pays.length > 0;
      }
      if (!canSend) {
        const isClientSide = conv.clientId === args.userId;
        const plan = isClientSide ? "client" : "professional";
        const sub = await activeSub(db, args.userId, plan);
        canSend = sub !== null;
        needsPlan = isClientSide ? "KYVA CLIENT" : "KYVA PROFESSIONAL";
      }
      return {
        messages: msgs.map((m) => ({
          id: m.id,
          senderId: m.senderId,
          body: m.body,
          mine: m.senderId === args.userId,
          read: m.readAt !== null,
          createdAt: m.createdAt.toISOString()
        })),
        otherName: other[0]?.name ?? "",
        otherAvatarUrl: other[0] ? await blobUrl(ctx, other[0].avatarBlobKey) : "",
        otherId,
        peerPublicKey: other[0]?.chatPublicKey ?? "",
        canSend,
        needsPlan,
        contractId: conv.contractId ?? null
      };
    }
  }),
  sendMessage: defineAction({
    description: "Sends a KYVA CONNECT message. Requires the matching active membership or a paid contract on the conversation. The body arrives already encrypted end-to-end by the sender's device (AES-GCM ciphertext, prefix e2ee1:) and is stored verbatim \u2014 the server cannot read it.",
    request: object({
      conversationId: number2().int().positive(),
      senderId: number2().int().positive(),
      body: string2().trim().min(1).max(2000)
    }),
    response: object({ id: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const convs = await db.select().from(conversations).where(eq(conversations.id, args.conversationId)).limit(1);
      const conv = convs[0];
      if (!conv || conv.clientId !== args.senderId && conv.professionalId !== args.senderId) {
        throw new Error("Conversaci\xF3n no encontrada.");
      }
      await assertAccountActive(db, args.senderId);
      let allowed = false;
      if (conv.contractId) {
        const pays = await db.select().from(payments).where(and(eq(payments.contractId, conv.contractId), eq(payments.status, "confirmed_test")));
        allowed = pays.length > 0;
      }
      if (!allowed) {
        const plan = conv.clientId === args.senderId ? "client" : "professional";
        allowed = await activeSub(db, args.senderId, plan) !== null;
      }
      if (!allowed) {
        throw new Error("La mensajer\xEDa privada requiere tu membres\xEDa activa. Act\xEDvala en Planes por $50 MXN/mes.");
      }
      const lastMinute = await db.select().from(messages).where(eq(messages.senderId, args.senderId));
      const recentCount = lastMinute.filter((x) => x.createdAt.getTime() > Date.now() - 60000).length;
      if (recentCount >= 20) {
        throw new Error("Est\xE1s enviando mensajes demasiado r\xE1pido. Espera un momento e int\xE9ntalo de nuevo.");
      }
      const [m] = await db.insert(messages).values({ conversationId: conv.id, senderId: args.senderId, body: args.body }).returning({ id: messages.id });
      const otherId = conv.clientId === args.senderId ? conv.professionalId : conv.clientId;
      await notify(db, otherId, "message", "Tienes un mensaje nuevo en KYVA CONNECT.");
      ctx.invalidateQueries();
      return { id: m.id };
    }
  }),
  listContracts: defineAction({
    description: "Lists contracts where the user is client or professional (Mis contrataciones / gesti\xF3n de clientes).",
    request: object({ userId: number2().int().positive() }),
    response: object({
      contracts: array(object({
        id: number2(),
        title: string2(),
        scope: string2(),
        amount: number2(),
        status: string2(),
        clientId: number2(),
        clientName: string2(),
        professionalId: number2(),
        professionalName: string2(),
        role: string2(),
        hasReview: boolean2(),
        createdAt: string2(),
        updatedAt: string2()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(contracts).where(or(eq(contracts.clientId, args.userId), eq(contracts.professionalId, args.userId))).orderBy(desc(contracts.id));
      const out = [];
      for (const c of rows) {
        const client = await db.select().from(users).where(eq(users.id, c.clientId)).limit(1);
        const pro = await db.select().from(users).where(eq(users.id, c.professionalId)).limit(1);
        const rev = await db.select().from(reviews).where(eq(reviews.contractId, c.id)).limit(1);
        out.push({
          id: c.id,
          title: c.title,
          scope: c.scope,
          amount: c.amount,
          status: c.status,
          clientId: c.clientId,
          clientName: client[0]?.name ?? "",
          professionalId: c.professionalId,
          professionalName: pro[0]?.name ?? "",
          role: c.clientId === args.userId ? "client" : "professional",
          hasReview: rev.length > 0,
          createdAt: c.createdAt.toISOString(),
          updatedAt: c.updatedAt.toISOString()
        });
      }
      return { contracts: out };
    }
  }),
  payContract: defineAction({
    description: "KYVA PAY test-mode checkout: records the service payment, confirms the contract and \u2014 in the same flow \u2014 creates the professional's guaranteed settlement (payouts ledger) for exactly the 95% net with its own folio, then notifies both parties. No real money moves in the test environment; in live mode the same settlement is the Stripe Connect destination transfer.",
    request: object({
      contractId: number2().int().positive(),
      userId: number2().int().positive(),
      method: _enum(["card", "spei"])
    }),
    response: object({ paymentId: number2(), reference: string2(), commission: number2(), proNet: number2(), payoutId: number2(), payoutReference: string2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "pay_contract", 10, 60);
      const rows = await db.select().from(contracts).where(eq(contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || c.clientId !== args.userId)
        throw new Error("Contrataci\xF3n no encontrada.");
      if (c.status !== "pending_payment")
        throw new Error("Esta contrataci\xF3n ya no est\xE1 pendiente de pago.");
      const existing = await db.select().from(payments).where(and(eq(payments.contractId, c.id), eq(payments.status, "confirmed_test")));
      if (existing.length > 0)
        throw new Error("Este pago ya fue registrado (protecci\xF3n contra pagos duplicados).");
      const { commission, proNet } = splitServicePayment(c.amount);
      const reference = ref("KYVA-PAY");
      const [pay] = await db.insert(payments).values({
        userId: args.userId,
        counterpartyId: c.professionalId,
        kind: "service",
        contractId: c.id,
        amount: c.amount,
        method: args.method,
        status: "confirmed_test",
        reference,
        commissionMxn: commission,
        proNetMxn: proNet
      }).returning({ id: payments.id });
      const payoutReference = ref("KYVA-LIQ");
      const [payout] = await db.insert(payouts).values({
        paymentId: pay.id,
        professionalId: c.professionalId,
        contractId: c.id,
        grossMxn: c.amount,
        commissionMxn: commission,
        netMxn: proNet,
        status: "guaranteed",
        reference: payoutReference
      }).returning({ id: payouts.id });
      await db.update(contracts).set({ status: "paid", updatedAt: new Date }).where(eq(contracts.id, c.id));
      await notify(db, c.professionalId, "payment", `Pago confirmado (entorno de pruebas): $${c.amount.toLocaleString("es-MX")} MXN por \u201C${c.title}\u201D. Tu liquidaci\xF3n neta de $${proNet.toLocaleString("es-MX")} MXN (95%) qued\xF3 GARANTIZADA y registrada a tu nombre con el folio ${payoutReference}; la comisi\xF3n KYVA del 5% es $${commission.toLocaleString("es-MX")} MXN. Puedes verla en KYVA WALLET.`);
      await notify(db, args.userId, "payment", `Pago registrado (entorno de pruebas): $${c.amount.toLocaleString("es-MX")} MXN por \u201C${c.title}\u201D. Comprobante ${reference}. La liquidaci\xF3n del profesional (95%, $${proNet.toLocaleString("es-MX")} MXN) qued\xF3 garantizada con el folio ${payoutReference}; KYVA retiene solo su comisi\xF3n del 5% ($${commission.toLocaleString("es-MX")} MXN).`);
      ctx.invalidateQueries();
      return { paymentId: pay.id, reference, commission, proNet, payoutId: payout.id, payoutReference };
    }
  }),
  updateContractStatus: defineAction({
    description: "Moves a contract through its lifecycle: start work, mark delivered, complete, cancel, request refund or open a dispute.",
    request: object({
      contractId: number2().int().positive(),
      userId: number2().int().positive(),
      action: _enum(["start", "deliver", "complete", "cancel", "refund", "dispute"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(contracts).where(eq(contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || c.clientId !== args.userId && c.professionalId !== args.userId)
        throw new Error("Contrataci\xF3n no encontrada.");
      await assertAccountActive(db, args.userId);
      const isClient = c.clientId === args.userId;
      const transitions = {
        start: { from: ["paid"], to: "in_progress", byClient: false, note: "El profesional inici\xF3 el servicio." },
        deliver: { from: ["in_progress", "paid"], to: "delivered", byClient: false, note: "El profesional marc\xF3 el servicio como entregado." },
        complete: { from: ["delivered"], to: "completed", byClient: true, note: "El cliente confirm\xF3 la recepci\xF3n: contrataci\xF3n completada." },
        cancel: { from: ["pending_payment", "paid"], to: "cancelled", byClient: null, note: "La contrataci\xF3n fue cancelada." },
        refund: { from: ["paid", "in_progress", "delivered"], to: "refund_requested", byClient: true, note: "El cliente solicit\xF3 un reembolso." },
        dispute: { from: ["paid", "in_progress", "delivered", "completed"], to: "disputed", byClient: null, note: "Se abri\xF3 una disputa. El equipo KYVA revisar\xE1 el caso." }
      };
      const t = transitions[args.action];
      if (!t.from.includes(c.status))
        throw new Error(`No se puede realizar esta acci\xF3n con el estado actual (${c.status}).`);
      if (t.byClient === true && !isClient)
        throw new Error("Solo el cliente puede realizar esta acci\xF3n.");
      if (t.byClient === false && isClient)
        throw new Error("Solo el profesional puede realizar esta acci\xF3n.");
      await db.update(contracts).set({
        status: t.to,
        updatedAt: new Date,
        ...args.action === "refund" ? { refundFromStatus: c.status } : {}
      }).where(eq(contracts.id, c.id));
      const otherId = isClient ? c.professionalId : c.clientId;
      await notify(db, otherId, "contract", `${t.note} (\u201C${c.title}\u201D)`);
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  subscribe: defineAction({
    description: "Activates KYVA CLIENT or KYVA PROFESSIONAL ($50 MXN/month) through the KYVA PAY test checkout.",
    request: object({
      userId: number2().int().positive(),
      plan: _enum(["client", "professional"]),
      method: _enum(["card", "spei"])
    }),
    response: object({ subscription: subscriptionShape, reference: string2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      const current = await activeSub(db, args.userId, args.plan);
      if (current)
        throw new Error("Ya tienes esta membres\xEDa activa.");
      const reference = ref("KYVA-SUB");
      await db.insert(payments).values({
        userId: args.userId,
        kind: "subscription",
        plan: args.plan,
        amount: 50,
        method: args.method,
        status: "confirmed_test",
        reference,
        commissionMxn: 50,
        proNetMxn: 0
      });
      const now = new Date;
      const end = new Date(now.getTime() + 30 * 86400000);
      const cancelled = await db.select().from(subscriptions).where(and(eq(subscriptions.userId, args.userId), eq(subscriptions.plan, args.plan), eq(subscriptions.status, "cancelled"))).limit(1);
      let sub;
      if (cancelled[0]) {
        const [s] = await db.update(subscriptions).set({ status: "active", startedAt: now, currentPeriodEnd: end }).where(eq(subscriptions.id, cancelled[0].id)).returning();
        sub = s;
      } else {
        const [s] = await db.insert(subscriptions).values({ userId: args.userId, plan: args.plan, status: "active", priceMxn: 50, startedAt: now, currentPeriodEnd: end }).returning();
        sub = s;
      }
      await notify(db, args.userId, "subscription", `Tu membres\xEDa ${args.plan === "client" ? "KYVA CLIENT" : "KYVA PROFESSIONAL"} est\xE1 activa hasta el ${end.toLocaleDateString("es-MX")}.`);
      ctx.invalidateQueries();
      return { subscription: toSub(sub), reference };
    }
  }),
  cancelSubscription: defineAction({
    description: "Cancels a KYVA membership (it stays usable until the end of the paid period).",
    request: object({
      userId: number2().int().positive(),
      subscriptionId: number2().int().positive()
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(subscriptions).where(eq(subscriptions.id, args.subscriptionId)).limit(1);
      await assertAccountActive(db, args.userId);
      if (!rows[0] || rows[0].userId !== args.userId)
        throw new Error("Membres\xEDa no encontrada.");
      await db.update(subscriptions).set({ status: "cancelled" }).where(eq(subscriptions.id, args.subscriptionId));
      await notify(db, args.userId, "subscription", "Cancelaste tu membres\xEDa. Seguir\xE1 activa hasta el fin del periodo pagado y no se har\xE1n m\xE1s cargos.");
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  switchRole: defineAction({
    description: "Switches the account's active role (client \u2194 professional) under the per-role membership rule: if the target role's membership is already active nothing is erased; otherwise the source role's membership is cancelled and its role data (professional profile and services, or open client requests) is permanently deleted, exactly as the user confirmed in the role-switch dialog.",
    request: object({
      userId: number2().int().positive(),
      targetRole: _enum(["client", "professional"]),
      confirmErase: literal(true)
    }),
    response: object({
      ok: literal(true),
      erased: boolean2(),
      deletedServices: number2(),
      deletedRequests: number2(),
      cancelledPlan: string2()
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "switch_role", 5, 1440);
      const userRows = await db.select().from(users).where(eq(users.id, args.userId)).limit(1);
      const u = userRows[0];
      if (!u)
        throw new Error("Cuenta no encontrada.");
      if (u.accountType === "admin")
        throw new Error("La cuenta administradora no cambia de rol.");
      const target = args.targetRole;
      const source = target === "client" ? "professional" : "client";
      const targetSub = await activeSub(db, args.userId, target);
      if (targetSub) {
        await db.update(users).set({ accountType: target }).where(eq(users.id, args.userId));
        await notify(db, args.userId, "account", `Ahora est\xE1s usando KYVA como ${target === "client" ? "cliente" : "profesional"}. Conservas las membres\xEDas de ambos roles y puedes cambiar cuando quieras.`);
        ctx.invalidateQueries();
        return { ok: true, erased: false, deletedServices: 0, deletedRequests: 0, cancelledPlan: "" };
      }
      let deletedServices = 0;
      let deletedRequests = 0;
      if (source === "professional") {
        const profRows = await db.select().from(profiles).where(eq(profiles.userId, args.userId)).limit(1);
        const prof = profRows[0];
        if (prof) {
          const svc = await db.select().from(services).where(eq(services.profileId, prof.id));
          deletedServices = svc.length;
          await db.delete(services).where(eq(services.profileId, prof.id));
          await db.delete(profileViews).where(eq(profileViews.profileId, prof.id));
          await db.delete(favorites).where(eq(favorites.profileId, prof.id));
          await db.update(bookings).set({ profileId: null }).where(eq(bookings.profileId, prof.id));
          await db.delete(profiles).where(eq(profiles.id, prof.id));
        }
      } else {
        const openReqs = await db.select().from(requests).where(and(eq(requests.clientId, args.userId), eq(requests.status, "open")));
        deletedRequests = openReqs.length;
        for (const r of openReqs) {
          await db.delete(proposals).where(eq(proposals.requestId, r.id));
          await db.delete(requests).where(eq(requests.id, r.id));
        }
      }
      const sourceSub = await activeSub(db, args.userId, source);
      let cancelledPlan = "";
      if (sourceSub) {
        await db.update(subscriptions).set({ status: "cancelled" }).where(eq(subscriptions.id, sourceSub.id));
        cancelledPlan = source;
      }
      await db.update(users).set({ accountType: target }).where(eq(users.id, args.userId));
      await notify(db, args.userId, "account", source === "professional" ? "Cambiaste al rol de cliente: tu perfil de proveedor y sus servicios se eliminaron de forma permanente y tu membres\xEDa KYVA PROFESSIONAL se cancel\xF3." : "Cambiaste al rol de profesional: tus solicitudes abiertas como cliente se eliminaron de forma permanente y tu membres\xEDa KYVA CLIENT se cancel\xF3.");
      ctx.invalidateQueries();
      return { ok: true, erased: true, deletedServices, deletedRequests, cancelledPlan };
    }
  }),
  myPayments: defineAction({
    description: "Lists the client's KYVA PAY payment history (services and subscriptions) with receipts.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      payments: array(object({
        id: number2(),
        kind: string2(),
        plan: string2(),
        amount: number2(),
        method: string2(),
        status: string2(),
        reference: string2(),
        counterpartyName: string2(),
        contractTitle: string2(),
        commissionMxn: number2(),
        proNetMxn: number2(),
        createdAt: string2()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(payments).where(eq(payments.userId, args.userId)).orderBy(desc(payments.id));
      const out = [];
      for (const p of rows) {
        let counterpartyName = "";
        let contractTitle = "";
        if (p.counterpartyId) {
          const u = await db.select().from(users).where(eq(users.id, p.counterpartyId)).limit(1);
          counterpartyName = u[0]?.name ?? "";
        }
        if (p.contractId) {
          const c = await db.select().from(contracts).where(eq(contracts.id, p.contractId)).limit(1);
          contractTitle = c[0]?.title ?? "";
        }
        out.push({
          id: p.id,
          kind: p.kind,
          plan: p.plan,
          amount: p.amount,
          method: p.method,
          status: p.status,
          reference: p.reference,
          counterpartyName,
          contractTitle,
          commissionMxn: p.commissionMxn,
          proNetMxn: p.proNetMxn,
          createdAt: p.createdAt.toISOString()
        });
      }
      return { payments: out };
    }
  }),
  wallet: defineAction({
    description: "KYVA WALLET: the professional's received payments with the Stripe Connect split (95% net to the professional, 5% KYVA commission), each with its guaranteed-settlement status and folio from the payouts ledger, totals and payout-account status. KYVA does not custody funds: settlements are ledger obligations paid out through Stripe Connect.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      received: array(object({
        id: number2(),
        amount: number2(),
        commissionMxn: number2(),
        proNetMxn: number2(),
        method: string2(),
        status: string2(),
        reference: string2(),
        payoutStatus: string2(),
        payoutReference: string2(),
        clientName: string2(),
        contractTitle: string2(),
        contractStatus: string2(),
        createdAt: string2()
      })),
      totalReceived: number2(),
      totalGuaranteed: number2(),
      guaranteedCount: number2(),
      totalGross: number2(),
      totalCommission: number2(),
      pendingContracts: number2(),
      completedContracts: number2(),
      payout: object({
        provider: string2(),
        providerConnected: boolean2(),
        liveCharges: boolean2(),
        mode: string2(),
        hasAccount: boolean2(),
        payoutsEnabled: boolean2(),
        requested: boolean2()
      }),
      balance: number2(),
      depositFeeRate: number2(),
      deposits: array(object({
        id: number2(),
        grossMxn: number2(),
        feeMxn: number2(),
        netMxn: number2(),
        method: string2(),
        status: string2(),
        reference: string2(),
        createdAt: string2()
      })),
      totalDepositFees: number2()
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(payments).where(and(eq(payments.counterpartyId, args.userId), eq(payments.kind, "service"))).orderBy(desc(payments.id));
      const payoutRows = await db.select().from(payouts).where(eq(payouts.professionalId, args.userId));
      const payoutByPayment = new Map(payoutRows.map((po) => [po.paymentId, po]));
      const received = [];
      let totalNet = 0;
      let totalGross = 0;
      let totalCommission = 0;
      let totalGuaranteed = 0;
      let guaranteedCount = 0;
      for (const p of rows) {
        const client = await db.select().from(users).where(eq(users.id, p.userId)).limit(1);
        const contract = p.contractId ? (await db.select().from(contracts).where(eq(contracts.id, p.contractId)).limit(1))[0] : undefined;
        const eff = p.commissionMxn > 0 || p.proNetMxn > 0 ? { commission: p.commissionMxn, proNet: p.proNetMxn } : splitServicePayment(p.amount);
        if (p.status === "confirmed_test") {
          totalNet += eff.proNet;
          totalGross += p.amount;
          totalCommission += eff.commission;
        }
        const po = payoutByPayment.get(p.id);
        if (po && po.status === "guaranteed") {
          totalGuaranteed += po.netMxn;
          guaranteedCount += 1;
        }
        received.push({
          id: p.id,
          amount: p.amount,
          commissionMxn: eff.commission,
          proNetMxn: eff.proNet,
          method: p.method,
          status: p.status,
          reference: p.reference,
          payoutStatus: po?.status ?? "",
          payoutReference: po?.reference ?? "",
          clientName: client[0]?.name ?? "",
          contractTitle: contract?.title ?? "",
          contractStatus: contract?.status ?? "",
          createdAt: p.createdAt.toISOString()
        });
      }
      const myContracts = await db.select().from(contracts).where(eq(contracts.professionalId, args.userId));
      const profRows = await db.select().from(profiles).where(eq(profiles.userId, args.userId)).limit(1);
      const prof = profRows[0];
      const me = await db.select().from(users).where(eq(users.id, args.userId)).limit(1);
      const depRows = await db.select().from(walletDeposits).where(eq(walletDeposits.userId, args.userId)).orderBy(desc(walletDeposits.id));
      return {
        received,
        totalReceived: totalNet,
        totalGuaranteed,
        guaranteedCount,
        totalGross,
        totalCommission,
        pendingContracts: myContracts.filter((c) => c.status === "pending_payment").length,
        completedContracts: myContracts.filter((c) => c.status === "completed").length,
        payout: {
          provider: PAYMENT_PROVIDER.name,
          providerConnected: PAYMENT_PROVIDER.accountConnected,
          liveCharges: PAYMENT_PROVIDER.liveCharges,
          mode: PAYMENT_PROVIDER.mode,
          hasAccount: (prof?.stripeAccountId ?? "") !== "",
          payoutsEnabled: prof?.payoutsEnabled ?? false,
          requested: prof?.payoutRequestedAt != null
        },
        balance: me[0]?.walletBalanceMxn ?? 0,
        depositFeeRate: WALLET_DEPOSIT_FEE_RATE,
        deposits: depRows.map((d) => ({
          id: d.id,
          grossMxn: d.grossMxn,
          feeMxn: d.feeMxn,
          netMxn: d.netMxn,
          method: d.method,
          status: d.status,
          reference: d.reference,
          createdAt: d.createdAt.toISOString()
        })),
        totalDepositFees: depRows.reduce((a, d) => a + d.feeMxn, 0)
      };
    }
  }),
  depositWallet: defineAction({
    description: "Funds the client's KYVA WALLET: a transparent 2% deposit fee goes to KYVA and the net is credited to the wallet balance. KYVA PAY test mode \u2014 a recorded test deposit, no real charge.",
    request: object({
      userId: number2().int().positive(),
      amount: number2().int().min(50).max(1e5),
      method: _enum(["card", "spei"]).default("card")
    }),
    response: object({ depositId: number2(), reference: string2(), grossMxn: number2(), feeMxn: number2(), netMxn: number2(), balance: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "wallet_deposit", 10, 60);
      const feeMxn = Math.round(args.amount * WALLET_DEPOSIT_FEE_RATE);
      const netMxn = args.amount - feeMxn;
      const reference = ref("KYVA-WALLET");
      const [d] = await db.insert(walletDeposits).values({ userId: args.userId, grossMxn: args.amount, feeMxn, netMxn, method: args.method, reference }).returning({ id: walletDeposits.id });
      const me = await db.select().from(users).where(eq(users.id, args.userId)).limit(1);
      const balance = (me[0]?.walletBalanceMxn ?? 0) + netMxn;
      await db.update(users).set({ walletBalanceMxn: balance }).where(eq(users.id, args.userId));
      await notify(db, args.userId, "payment", `Dep\xF3sito a tu KYVA WALLET (entorno de pruebas): ${args.amount.toLocaleString("es-MX")} MXN, cargo por dep\xF3sito 2%: ${feeMxn.toLocaleString("es-MX")} MXN, acreditado: ${netMxn.toLocaleString("es-MX")} MXN. Comprobante ${reference}.`);
      ctx.invalidateQueries();
      return { depositId: d.id, reference, grossMxn: args.amount, feeMxn, netMxn, balance };
    }
  }),
  requestStripeOnboarding: defineAction({
    description: "Records a professional's request to connect their Stripe Connect payout account. KYVA never collects card or bank numbers; onboarding happens on Stripe-hosted pages once the platform account is connected.",
    request: object({ userId: number2().int().positive() }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const profRows = await db.select().from(profiles).where(eq(profiles.userId, args.userId)).limit(1);
      const prof = profRows[0];
      if (!prof)
        throw new Error("Primero crea tu perfil profesional.");
      await assertAccountActive(db, args.userId);
      if (prof.payoutRequestedAt)
        return { ok: true };
      await db.update(profiles).set({ payoutRequestedAt: new Date }).where(eq(profiles.id, prof.id));
      const admins = await db.select().from(users).where(eq(users.accountType, "admin"));
      for (const a of admins) {
        await notify(db, a.id, "payment", `Solicitud de conexi\xF3n de cobros (Stripe Connect): el usuario #${args.userId} pidi\xF3 vincular su cuenta de liquidaci\xF3n.`);
      }
      await notify(db, args.userId, "payment", "Recibimos tu solicitud para conectar tus cobros con Stripe Connect. La cuenta de la plataforma ya est\xE1 conectada; cuando se active el cobro real completar\xE1s tu registro seguro directamente en Stripe (KYVA nunca te pedir\xE1 tu tarjeta o cuenta bancaria por chat). Por ahora KYVA PAY sigue en modo de pruebas y no se mueve dinero real.");
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  createReview: defineAction({
    description: "Client reviews a completed contract: quality, communication, professionalism and punctuality (1\u20135).",
    request: object({
      contractId: number2().int().positive(),
      clientId: number2().int().positive(),
      quality: number2().int().min(1).max(5),
      communication: number2().int().min(1).max(5),
      professionalism: number2().int().min(1).max(5),
      punctuality: number2().int().min(1).max(5),
      comment: string2().trim().max(1000).default("")
    }),
    response: object({ id: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "create_review", 10, 60);
      const rows = await db.select().from(contracts).where(eq(contracts.id, args.contractId)).limit(1);
      const c = rows[0];
      if (!c || c.clientId !== args.clientId)
        throw new Error("Contrataci\xF3n no encontrada.");
      if (c.status !== "completed")
        throw new Error("Solo puedes calificar contrataciones completadas.");
      const dup = await db.select().from(reviews).where(eq(reviews.contractId, c.id)).limit(1);
      if (dup.length > 0)
        throw new Error("Ya calificaste esta contrataci\xF3n.");
      const [r] = await db.insert(reviews).values({
        contractId: c.id,
        clientId: args.clientId,
        professionalId: c.professionalId,
        quality: args.quality,
        communication: args.communication,
        professionalism: args.professionalism,
        punctuality: args.punctuality,
        comment: args.comment
      }).returning({ id: reviews.id });
      await notify(db, c.professionalId, "review", `Recibiste una rese\xF1a por \u201C${c.title}\u201D.`);
      ctx.invalidateQueries();
      return { id: r.id };
    }
  }),
  respondReview: defineAction({
    description: "Professional replies publicly to a review of their work.",
    request: object({
      reviewId: number2().int().positive(),
      userId: number2().int().positive(),
      response: string2().trim().min(2).max(600)
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(reviews).where(eq(reviews.id, args.reviewId)).limit(1);
      if (!rows[0] || rows[0].professionalId !== args.userId)
        throw new Error("Rese\xF1a no encontrada.");
      await assertAccountActive(db, args.userId);
      await db.update(reviews).set({ response: args.response }).where(eq(reviews.id, args.reviewId));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  myReviews: defineAction({
    description: "Lists reviews received by the professional, for the reputation panel.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      reviews: array(object({
        id: number2(),
        clientName: string2(),
        contractTitle: string2(),
        quality: number2(),
        communication: number2(),
        professionalism: number2(),
        punctuality: number2(),
        average: number2(),
        comment: string2(),
        response: string2(),
        createdAt: string2()
      })),
      rating: number2().nullable()
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(reviews).where(eq(reviews.professionalId, args.userId)).orderBy(desc(reviews.id));
      const out = [];
      for (const r of rows) {
        const client = await db.select().from(users).where(eq(users.id, r.clientId)).limit(1);
        const contract = await db.select().from(contracts).where(eq(contracts.id, r.contractId)).limit(1);
        out.push({
          id: r.id,
          clientName: client[0]?.name ?? "",
          contractTitle: contract[0]?.title ?? "",
          quality: r.quality,
          communication: r.communication,
          professionalism: r.professionalism,
          punctuality: r.punctuality,
          average: Math.round((r.quality + r.communication + r.professionalism + r.punctuality) / 4 * 10) / 10,
          comment: r.comment,
          response: r.response,
          createdAt: r.createdAt.toISOString()
        });
      }
      const { rating } = await ratingFor(db, args.userId);
      return { reviews: out, rating };
    }
  }),
  listNotifications: defineAction({
    description: "Lists the user's notification center, newest first.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      notifications: array(object({
        id: number2(),
        kind: string2(),
        text: string2(),
        read: boolean2(),
        createdAt: string2()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(notifications).where(eq(notifications.userId, args.userId)).orderBy(desc(notifications.id)).limit(60);
      return {
        notifications: rows.map((n) => ({
          id: n.id,
          kind: n.kind,
          text: n.text,
          read: n.read,
          createdAt: n.createdAt.toISOString()
        }))
      };
    }
  }),
  markNotificationsRead: defineAction({
    description: "Marks all of the user's notifications as read.",
    request: object({ userId: number2().int().positive() }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      await db.update(notifications).set({ read: true }).where(eq(notifications.userId, args.userId));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  submitVerification: defineAction({
    description: "Submits identity, credentials or documents for KYVA VERIFIED review. A credentials (provider) verification REQUIRES the c\xE9dula profesional image attached: without it the submission is automatically rejected, because a verified provider account means a proven professional license.",
    request: object({
      userId: number2().int().positive(),
      kind: _enum(["identity", "credentials", "documents"]),
      detail: string2().trim().min(5).max(500),
      cedulaNumber: string2().trim().max(40).default(""),
      cedulaImage: object({ dataBase64: string2().min(100).max(8000000), mimeType: string2().max(40) }).optional()
    }),
    response: object({ id: number2(), status: string2(), autoRejected: boolean2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, `user:${args.userId}`, "submit_verification", 6, 1440);
      let cedulaBlobKey = "";
      if (args.cedulaImage) {
        const bytes = decodeImageUpload(args.cedulaImage.dataBase64, args.cedulaImage.mimeType);
        cedulaBlobKey = `cedulas/user-${args.userId}-${Date.now()}`;
        await ctx.blobs.put(cedulaBlobKey, bytes, { contentType: args.cedulaImage.mimeType });
      }
      const autoRejected = args.kind === "credentials" && cedulaBlobKey === "";
      const reviewNote = autoRejected ? "Rechazo autom\xE1tico: no adjuntaste tu c\xE9dula profesional. La verificaci\xF3n de credenciales de KYVA exige la c\xE9dula; vuelve a enviarla con la imagen de tu c\xE9dula adjunta." : "";
      const [v] = await db.insert(verifications).values({
        userId: args.userId,
        kind: args.kind,
        detail: args.detail,
        cedulaBlobKey,
        cedulaNumber: args.cedulaNumber,
        reviewNote,
        status: autoRejected ? "rejected" : "pending"
      }).returning({ id: verifications.id });
      if (autoRejected) {
        await notify(db, args.userId, "verification", "Tu verificaci\xF3n de credenciales fue rechazada autom\xE1ticamente: no adjuntaste tu c\xE9dula profesional. Adjunta la imagen de tu c\xE9dula y vuelve a enviarla.");
      } else {
        const admins = await db.select().from(users).where(eq(users.accountType, "admin"));
        for (const a of admins) {
          await notify(db, a.id, "verification", `Nueva solicitud de verificaci\xF3n (${args.kind === "credentials" ? "credenciales" : args.kind === "identity" ? "identidad" : "documentos"}) del usuario #${args.userId} en espera de tu revisi\xF3n.`);
        }
      }
      ctx.invalidateQueries();
      return { id: v.id, status: autoRejected ? "rejected" : "pending", autoRejected };
    }
  }),
  myVerifications: defineAction({
    description: "Lists the user's verification submissions and their review status.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      verifications: array(object({
        id: number2(),
        kind: string2(),
        detail: string2(),
        status: string2(),
        hasCedula: boolean2(),
        cedulaNumber: string2(),
        reviewNote: string2(),
        createdAt: string2()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(verifications).where(eq(verifications.userId, args.userId)).orderBy(desc(verifications.id));
      return {
        verifications: rows.map((v) => ({
          id: v.id,
          kind: v.kind,
          detail: v.detail,
          status: v.status,
          hasCedula: v.cedulaBlobKey !== "",
          cedulaNumber: v.cedulaNumber,
          reviewNote: v.reviewNote,
          createdAt: v.createdAt.toISOString()
        }))
      };
    }
  }),
  reportTarget: defineAction({
    description: "Reports a profile, request or review for KYVA moderation.",
    request: object({
      reporterId: number2().int().positive(),
      targetType: _enum(["profile", "request", "review", "user"]),
      targetId: number2().int().positive(),
      reason: string2().trim().min(5).max(600)
    }),
    response: object({ id: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      await assertAccountActive(db, args.reporterId);
      await enforceRateLimit(db, `user:${args.reporterId}`, "report_target", 10, 60);
      const [r] = await db.insert(reports).values({ reporterId: args.reporterId, targetType: args.targetType, targetId: args.targetId, reason: args.reason }).returning({ id: reports.id });
      ctx.invalidateQueries();
      return { id: r.id };
    }
  }),
  proStats: defineAction({
    description: "KYVA INSIGHTS: professional statistics computed only from real rows \u2014 profile views, requests received in their category, proposals, conversion, earnings and monthly performance.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      earnings: number2(),
      contractsTotal: number2(),
      contractsActive: number2(),
      contractsCompleted: number2(),
      proposalsSent: number2(),
      proposalsAccepted: number2(),
      rating: number2().nullable(),
      reviewCount: number2(),
      profileViews: number2(),
      requestsReceived: number2(),
      conversionPct: number2(),
      monthly: array(object({ month: string2(), earnings: number2(), contracts: number2() }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const contracts2 = await db.select().from(contracts).where(eq(contracts.professionalId, args.userId));
      const pays = await db.select().from(payments).where(and(eq(payments.counterpartyId, args.userId), eq(payments.kind, "service"), eq(payments.status, "confirmed_test")));
      const props = await db.select().from(proposals).where(eq(proposals.professionalId, args.userId));
      const { rating, reviewCount } = await ratingFor(db, args.userId);
      const profRows = await db.select().from(profiles).where(eq(profiles.userId, args.userId)).limit(1);
      let profileViews2 = 0;
      let requestsReceived = 0;
      if (profRows[0]) {
        const views = await db.select().from(profileViews).where(eq(profileViews.profileId, profRows[0].id));
        profileViews2 = views.length;
        const reqs = await db.select().from(requests).where(and(eq(requests.category, profRows[0].category), eq(requests.status, "open")));
        requestsReceived = reqs.filter((r) => r.clientId !== args.userId).length;
      }
      const accepted = props.filter((p) => p.status === "accepted").length;
      const monthly = [];
      const now = new Date;
      for (let i = 5;i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        monthly.push({
          month: key,
          earnings: pays.filter((p) => p.createdAt.toISOString().startsWith(key)).reduce((a, p) => a + p.amount, 0),
          contracts: contracts2.filter((c) => c.createdAt.toISOString().startsWith(key)).length
        });
      }
      return {
        earnings: pays.reduce((a, p) => a + p.amount, 0),
        contractsTotal: contracts2.length,
        contractsActive: contracts2.filter((c) => ["paid", "in_progress", "delivered"].includes(c.status)).length,
        contractsCompleted: contracts2.filter((c) => c.status === "completed").length,
        proposalsSent: props.length,
        proposalsAccepted: accepted,
        rating,
        reviewCount,
        profileViews: profileViews2,
        requestsReceived,
        conversionPct: props.length > 0 ? Math.round(accepted / props.length * 100) : 0,
        monthly
      };
    }
  }),
  adminOverview: defineAction({
    description: "KYVA ADMIN overview: platform metrics, users, pending verifications, open reports, payments and subscriptions. Admin accounts only.",
    request: object({ adminId: number2().int().positive() }),
    response: object({
      metrics: object({
        users: number2(),
        clients: number2(),
        professionals: number2(),
        companies: number2(),
        activeSubscriptions: number2(),
        mrr: number2(),
        requests: number2(),
        contracts: number2(),
        paymentsTotal: number2(),
        commissionRevenue: number2(),
        subscriptionRevenue: number2(),
        platformRevenue: number2(),
        verifiedProfessionals: number2(),
        openReports: number2(),
        disputedContracts: number2(),
        settlementsGuaranteedMxn: number2(),
        settlementsGuaranteedCount: number2(),
        settlementsReversedCount: number2()
      }),
      security: object({
        failedLogins24h: number2(),
        honeypotHits: number2(),
        registrations24h: number2(),
        abuseBlocked24h: number2(),
        abuseEvents24h: number2(),
        suspendedBlocked24h: number2(),
        passwordScheme: string2(),
        adminPasswordPending: boolean2()
      }),
      deployment: object({
        publicUrl: string2(),
        host: string2(),
        platform: string2(),
        ssl: string2(),
        buildCommand: string2(),
        outputDirectory: string2(),
        database: string2(),
        realtime: string2(),
        paymentProvider: string2(),
        paymentMode: string2(),
        liveCharges: boolean2(),
        commissionRate: number2()
      }),
      users: array(userShape.extend({ profileCategory: string2() })),
      verifications: array(object({
        id: number2(),
        userId: number2(),
        userName: string2(),
        kind: string2(),
        detail: string2(),
        status: string2(),
        hasCedula: boolean2(),
        cedulaNumber: string2(),
        reviewNote: string2(),
        createdAt: string2()
      })),
      professionals: array(object({
        profileId: number2(),
        userId: number2(),
        name: string2(),
        businessName: string2(),
        category: string2(),
        avatarUrl: string2(),
        isVip: boolean2(),
        credentialsReviewed: boolean2(),
        identityVerified: boolean2()
      })),
      reports: array(object({
        id: number2(),
        reporterName: string2(),
        targetType: string2(),
        targetId: number2(),
        reason: string2(),
        status: string2(),
        createdAt: string2()
      })),
      payments: array(object({
        id: number2(),
        kind: string2(),
        amount: number2(),
        commissionMxn: number2(),
        proNetMxn: number2(),
        status: string2(),
        reference: string2(),
        userName: string2(),
        createdAt: string2()
      })),
      disputes: array(object({
        id: number2(),
        contractId: number2(),
        contractTitle: string2(),
        reporterName: string2(),
        reason: string2(),
        evidence: string2(),
        status: string2(),
        resolution: string2(),
        createdAt: string2()
      })),
      payouts: array(object({
        id: number2(),
        reference: string2(),
        professionalName: string2(),
        contractTitle: string2(),
        grossMxn: number2(),
        commissionMxn: number2(),
        netMxn: number2(),
        status: string2(),
        createdAt: string2()
      })),
      refundRequests: array(object({
        contractId: number2(),
        title: string2(),
        clientName: string2(),
        professionalName: string2(),
        amount: number2(),
        commissionMxn: number2(),
        proNetMxn: number2(),
        paymentReference: string2(),
        fromStatus: string2(),
        requestedAt: string2()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const allUsers = await db.select().from(users).orderBy(desc(users.id));
      const allProfiles = await db.select().from(profiles);
      const subs = await db.select().from(subscriptions).where(eq(subscriptions.status, "active"));
      const allRequests = await db.select().from(requests);
      const allContracts = await db.select().from(contracts);
      const allPayments = await db.select().from(payments).orderBy(desc(payments.id));
      const allPayouts = await db.select().from(payouts).orderBy(desc(payouts.id));
      const verRows = await db.select().from(verifications).orderBy(desc(verifications.id));
      const repRows = await db.select().from(reports).orderBy(desc(reports.id));
      const dispRows = await db.select().from(disputes).orderBy(desc(disputes.id));
      const nameOf = (id) => allUsers.find((u) => u.id === id)?.name ?? "";
      return {
        metrics: {
          users: allUsers.length,
          clients: allUsers.filter((u) => u.accountType === "client").length,
          professionals: allUsers.filter((u) => u.accountType === "professional").length,
          companies: allUsers.filter((u) => u.accountType === "company").length,
          activeSubscriptions: subs.length,
          mrr: subs.reduce((a, s) => a + s.priceMxn, 0),
          requests: allRequests.length,
          contracts: allContracts.length,
          paymentsTotal: allPayments.filter((p) => p.status === "confirmed_test").reduce((a, p) => a + p.amount, 0),
          commissionRevenue: allPayments.filter((p) => p.status === "confirmed_test" && p.kind === "service").reduce((a, p) => a + (p.commissionMxn > 0 ? p.commissionMxn : Math.round(p.amount * PAYMENT_PROVIDER.commissionRate)), 0),
          subscriptionRevenue: allPayments.filter((p) => p.status === "confirmed_test" && p.kind === "subscription").reduce((a, p) => a + p.amount, 0),
          platformRevenue: allPayments.filter((p) => p.status === "confirmed_test").reduce((a, p) => a + (p.kind === "subscription" ? p.amount : p.commissionMxn > 0 ? p.commissionMxn : Math.round(p.amount * PAYMENT_PROVIDER.commissionRate)), 0),
          verifiedProfessionals: allProfiles.filter((p) => p.identityVerified).length,
          openReports: repRows.filter((r) => r.status === "open").length,
          disputedContracts: allContracts.filter((c) => c.status === "disputed").length,
          settlementsGuaranteedMxn: allPayouts.filter((po) => po.status === "guaranteed").reduce((a, po) => a + po.netMxn, 0),
          settlementsGuaranteedCount: allPayouts.filter((po) => po.status === "guaranteed").length,
          settlementsReversedCount: allPayouts.filter((po) => po.status === "reversed").length
        },
        security: await (async () => {
          const dayAgo = new Date(Date.now() - 24 * 60 * 60000);
          const secRows = await db.select().from(securityEvents);
          const abuseRows = await db.select().from(abuseEvents);
          return {
            failedLogins24h: secRows.filter((e) => e.kind === "login_fail" && e.createdAt >= dayAgo).length,
            honeypotHits: secRows.filter((e) => e.kind === "honeypot").length,
            registrations24h: secRows.filter((e) => e.kind === "register" && e.createdAt >= dayAgo).length,
            abuseBlocked24h: abuseRows.filter((e) => e.blocked && e.createdAt >= dayAgo).length,
            abuseEvents24h: abuseRows.filter((e) => e.createdAt >= dayAgo).length,
            suspendedBlocked24h: abuseRows.filter((e) => e.kind === "suspended_write" && e.blocked && e.createdAt >= dayAgo).length,
            passwordScheme: "PBKDF2-HMAC-SHA-256 \xB7 210 000 iteraciones \xB7 sal aleatoria por usuario (v3)",
            adminPasswordPending: allUsers.some((x) => x.accountType === "admin" && x.mustChangePassword)
          };
        })(),
        deployment: {
          publicUrl: DEPLOYMENT.publicUrl,
          host: DEPLOYMENT.host,
          platform: DEPLOYMENT.platform,
          ssl: DEPLOYMENT.ssl,
          buildCommand: DEPLOYMENT.buildCommand,
          outputDirectory: DEPLOYMENT.outputDirectory,
          database: DEPLOYMENT.database,
          realtime: DEPLOYMENT.realtime,
          paymentProvider: PAYMENT_PROVIDER.name,
          paymentMode: PAYMENT_PROVIDER.mode,
          liveCharges: PAYMENT_PROVIDER.liveCharges,
          commissionRate: PAYMENT_PROVIDER.commissionRate
        },
        users: await Promise.all(allUsers.map(async (u) => ({
          ...toUser(u, await blobUrl(ctx, u.avatarBlobKey)),
          profileCategory: allProfiles.find((p) => p.userId === u.id)?.category ?? ""
        }))),
        verifications: verRows.map((v) => ({
          id: v.id,
          userId: v.userId,
          userName: nameOf(v.userId),
          kind: v.kind,
          detail: v.detail,
          status: v.status,
          hasCedula: v.cedulaBlobKey !== "",
          cedulaNumber: v.cedulaNumber,
          reviewNote: v.reviewNote,
          createdAt: v.createdAt.toISOString()
        })),
        professionals: await Promise.all(allProfiles.map(async (p) => ({
          profileId: p.id,
          userId: p.userId,
          name: nameOf(p.userId),
          businessName: p.businessName,
          category: p.category,
          avatarUrl: await blobUrl(ctx, allUsers.find((u) => u.id === p.userId)?.avatarBlobKey ?? ""),
          isVip: p.isVip,
          credentialsReviewed: p.credentialsReviewed,
          identityVerified: p.identityVerified
        }))),
        reports: repRows.map((r) => ({
          id: r.id,
          reporterName: nameOf(r.reporterId),
          targetType: r.targetType,
          targetId: r.targetId,
          reason: r.reason,
          status: r.status,
          createdAt: r.createdAt.toISOString()
        })),
        payments: allPayments.slice(0, 30).map((p) => ({
          id: p.id,
          kind: p.kind,
          amount: p.amount,
          commissionMxn: p.kind === "subscription" ? p.amount : p.commissionMxn > 0 ? p.commissionMxn : Math.round(p.amount * PAYMENT_PROVIDER.commissionRate),
          proNetMxn: p.kind === "subscription" ? 0 : p.proNetMxn > 0 ? p.proNetMxn : p.amount - Math.round(p.amount * PAYMENT_PROVIDER.commissionRate),
          status: p.status,
          reference: p.reference,
          userName: nameOf(p.userId),
          createdAt: p.createdAt.toISOString()
        })),
        payouts: allPayouts.slice(0, 30).map((po) => ({
          id: po.id,
          reference: po.reference,
          professionalName: nameOf(po.professionalId),
          contractTitle: allContracts.find((c) => c.id === po.contractId)?.title ?? "",
          grossMxn: po.grossMxn,
          commissionMxn: po.commissionMxn,
          netMxn: po.netMxn,
          status: po.status,
          createdAt: po.createdAt.toISOString()
        })),
        disputes: dispRows.map((d) => ({
          id: d.id,
          contractId: d.contractId,
          contractTitle: allContracts.find((c) => c.id === d.contractId)?.title ?? "",
          reporterName: nameOf(d.reporterId),
          reason: d.reason,
          evidence: d.evidence,
          status: d.status,
          resolution: d.resolution,
          createdAt: d.createdAt.toISOString()
        })),
        refundRequests: allContracts.filter((c) => c.status === "refund_requested").map((c) => {
          const pay = allPayments.find((p) => p.contractId === c.id && p.kind === "service" && p.status === "confirmed_test");
          const eff = pay ? pay.commissionMxn > 0 || pay.proNetMxn > 0 ? { commission: pay.commissionMxn, proNet: pay.proNetMxn } : splitServicePayment(pay.amount) : splitServicePayment(c.amount);
          return {
            contractId: c.id,
            title: c.title,
            clientName: nameOf(c.clientId),
            professionalName: nameOf(c.professionalId),
            amount: pay?.amount ?? c.amount,
            commissionMxn: eff.commission,
            proNetMxn: eff.proNet,
            paymentReference: pay?.reference ?? "",
            fromStatus: c.refundFromStatus,
            requestedAt: c.updatedAt.toISOString()
          };
        })
      };
    }
  }),
  adminReviewVerification: defineAction({
    description: "Admin approves or rejects a KYVA VERIFIED submission; approval updates the profile badges.",
    request: object({
      adminId: number2().int().positive(),
      verificationId: number2().int().positive(),
      decision: _enum(["approved", "rejected"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(verifications).where(eq(verifications.id, args.verificationId)).limit(1);
      const v = rows[0];
      if (!v)
        throw new Error("Verificaci\xF3n no encontrada.");
      const missingCedula = v.kind === "credentials" && v.cedulaBlobKey === "";
      const decision = args.decision === "approved" && missingCedula ? "rejected" : args.decision;
      const reviewNote = missingCedula && args.decision === "approved" ? "Rechazada: no se puede aprobar una verificaci\xF3n de credenciales sin la c\xE9dula profesional adjunta." : v.reviewNote;
      await db.update(verifications).set({ status: decision, reviewNote }).where(eq(verifications.id, v.id));
      if (decision === "approved") {
        if (v.kind === "identity") {
          await db.update(profiles).set({ identityVerified: true }).where(eq(profiles.userId, v.userId));
        } else {
          await db.update(profiles).set({ credentialsReviewed: true }).where(eq(profiles.userId, v.userId));
        }
      }
      await notify(db, v.userId, "verification", decision === "approved" ? "Tu verificaci\xF3n fue aprobada. Tu insignia ya aparece en tu perfil." : missingCedula ? "Tu verificaci\xF3n de credenciales fue rechazada: falta tu c\xE9dula profesional. Adjunta la imagen de tu c\xE9dula y vuelve a enviarla." : "Tu verificaci\xF3n fue rechazada. Revisa el detalle y vuelve a enviarla.");
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  adminSetVip: defineAction({
    description: "Admin grants or revokes KYVA VIP on a professional profile. VIP is a provider distinction managed only from KYVA ADMIN.",
    request: object({
      adminId: number2().int().positive(),
      profileId: number2().int().positive(),
      vip: boolean2()
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(profiles).where(eq(profiles.id, args.profileId)).limit(1);
      const prof = rows[0];
      if (!prof)
        throw new Error("Perfil profesional no encontrado.");
      await db.update(profiles).set({ isVip: args.vip }).where(eq(profiles.id, prof.id));
      await notify(db, prof.userId, "verification", args.vip ? "KYVA ADMIN te otorg\xF3 la distinci\xF3n KYVA VIP. Ya aparece en tu perfil y en tus tarjetas del marketplace." : "Tu distinci\xF3n KYVA VIP fue retirada por KYVA ADMIN.");
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  adminSetUserStatus: defineAction({
    description: "Admin suspends or reactivates a user account.",
    request: object({
      adminId: number2().int().positive(),
      userId: number2().int().positive(),
      status: _enum(["active", "suspended"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const target = await db.select().from(users).where(eq(users.id, args.userId)).limit(1);
      if (!target[0])
        throw new Error("Usuario no encontrado.");
      if (target[0].accountType === "admin" && args.status === "suspended") {
        throw new Error("Las cuentas administradoras no se pueden suspender desde el panel.");
      }
      await db.update(users).set({ status: args.status }).where(eq(users.id, args.userId));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  adminResolveReport: defineAction({
    description: "Admin resolves or dismisses a moderation report.",
    request: object({
      adminId: number2().int().positive(),
      reportId: number2().int().positive(),
      status: _enum(["resolved", "dismissed"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      await db.update(reports).set({ status: args.status }).where(eq(reports.id, args.reportId));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  aiMatch: defineAction({
    description: "KYVA AI MATCH: parses a natural-language need (category, specialty, location, budget, modality, urgency, experience) and ranks real professionals with the reasons each one matches. Never invents credentials, availability or ratings.",
    request: object({
      text: string2().trim().min(10).max(600),
      lang: _enum(["es", "en"]).default("es"),
      userId: number2().int().min(0).default(0)
    }),
    response: object({
      parsed: object({
        category: string2(),
        specialty: string2(),
        location: string2(),
        budget: number2(),
        modality: string2(),
        urgency: string2(),
        yearsExperience: number2()
      }),
      matches: array(profileShape.extend({ score: number2(), reasons: array(string2()) }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      if (args.userId > 0)
        await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, "global:ai_match", "ai_match", 240, 60);
      if (args.userId > 0)
        await enforceRateLimit(db, `user:${args.userId}`, "ai_match", 30, 60);
      await ensureSeed(db);
      const catNames = CATEGORIES.map((c) => c[0]);
      const parsedSchema = object({
        category: string2(),
        specialty: string2(),
        location: string2(),
        budget: number2(),
        modality: string2(),
        urgency: string2(),
        yearsExperience: number2()
      });
      let parsed = {
        category: "",
        specialty: "",
        location: "",
        budget: 0,
        modality: "",
        urgency: "",
        yearsExperience: 0
      };
      try {
        const out = await ctx.inference.complete(`Analiza esta necesidad de servicio escrita en lenguaje natural y extrae los campos. ` + `Las categor\xEDas v\xE1lidas son exactamente: ${catNames.join(", ")}. ` + `Si la necesidad encaja en una de ellas, category debe ser ese nombre exacto; si no encaja en ninguna, deja category vac\xEDo. ` + `specialty: la especialidad concreta mencionada o inferida del texto (vac\xEDo si no hay). ` + `location: ciudad/estado mencionados (vac\xEDo si no hay). ` + `budget: presupuesto en pesos mexicanos como n\xFAmero entero (0 si no se menciona). ` + `modality: "presencial", "remoto" o vac\xEDo. urgency: "baja", "media", "alta" o vac\xEDo. ` + `yearsExperience: a\xF1os m\xEDnimos de experiencia pedidos (0 si no se mencionan). ` + `Necesidad: "${args.text}"`, { schema: parsedSchema });
        parsed = {
          category: catNames.includes(out.category) ? out.category : "",
          specialty: out.specialty ?? "",
          location: out.location ?? "",
          budget: Math.max(0, Math.round(out.budget ?? 0)),
          modality: ["presencial", "remoto"].includes(out.modality) ? out.modality : "",
          urgency: ["baja", "media", "alta"].includes(out.urgency) ? out.urgency : "",
          yearsExperience: Math.max(0, Math.round(out.yearsExperience ?? 0))
        };
      } catch {
        const norm = normalizeText(args.text);
        const hit = CATEGORIES.find(([name]) => norm.includes(normalizeText(name).split(" ")[0]));
        parsed = { ...parsed, category: hit ? hit[0] : "" };
      }
      const rows = await db.select().from(profiles);
      const en = args.lang === "en";
      const scored = [];
      for (const p of rows) {
        let score = 0;
        const reasons = [];
        if (parsed.category && p.category === parsed.category) {
          score += 40;
          reasons.push(en ? `Category: ${p.category}` : `Categor\xEDa: ${p.category}`);
        }
        if (parsed.specialty) {
          const hay = normalizeText(`${p.specialties} ${p.headline}`);
          if (textMatches(hay, parsed.specialty)) {
            score += 25;
            reasons.push(en ? `Specialty matches \u201C${parsed.specialty}\u201D` : `Especialidad af\xEDn: ${parsed.specialty}`);
          }
        }
        if (parsed.location && normalizeText(p.location).includes(normalizeText(parsed.location))) {
          score += 15;
          reasons.push(en ? `Located in ${p.location}` : `Ubicaci\xF3n: ${p.location}`);
        }
        if (parsed.modality && (p.modality === parsed.modality || p.modality === "ambos")) {
          score += 8;
          reasons.push(en ? "Modality compatible" : "Modalidad compatible");
        }
        if (parsed.budget > 0 && p.priceFrom > 0 && p.priceFrom <= parsed.budget) {
          score += 8;
          reasons.push(en ? `From $${p.priceFrom.toLocaleString("en-US")} MXN, within your budget` : `Desde $${p.priceFrom.toLocaleString("es-MX")} MXN, dentro de tu presupuesto`);
        }
        if (parsed.yearsExperience > 0 && p.yearsExperience >= parsed.yearsExperience) {
          score += 6;
          reasons.push(en ? `${p.yearsExperience} years of experience` : `${p.yearsExperience} a\xF1os de experiencia`);
        }
        if (p.identityVerified) {
          score += 4;
          reasons.push(en ? "Identity verified by KYVA" : "Identidad verificada por KYVA");
        }
        const textHit = textMatches(`${p.businessName} ${p.headline} ${p.category} ${p.specialties} ${p.location}`, args.text);
        if (textHit)
          score += 10;
        if (score > 0)
          scored.push({ p, score, reasons });
      }
      scored.sort((a, b) => b.score - a.score);
      const top = scored.slice(0, 6);
      const matches = await Promise.all(top.map(async (s) => ({ ...await toProfile(db, s.p, ctx), score: s.score, reasons: s.reasons })));
      return { parsed, matches };
    }
  }),
  briefAssist: defineAction({
    description: "KYVA BRIEF: turns structured brief fields (description, objectives, budget, dates, deliverables, requirements, location, modality) into a clear, well-structured request draft the client can review and publish.",
    request: object({
      description: string2().trim().min(10).max(1200),
      objectives: string2().trim().max(600).default(""),
      budget: number2().int().min(0).max(1e8).default(0),
      desiredDate: string2().trim().max(60).default(""),
      deliverables: string2().trim().max(600).default(""),
      requirements: string2().trim().max(600).default(""),
      location: string2().trim().max(120).default(""),
      modality: _enum(["presencial", "remoto", "ambos"]).default("ambos"),
      category: string2().trim().max(60).default(""),
      lang: _enum(["es", "en"]).default("es"),
      userId: number2().int().min(0).default(0)
    }),
    response: object({
      title: string2(),
      description: string2(),
      specialty: string2()
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      if (args.userId > 0)
        await assertAccountActive(db, args.userId);
      await enforceRateLimit(db, "global:brief_assist", "brief_assist", 240, 60);
      if (args.userId > 0)
        await enforceRateLimit(db, `user:${args.userId}`, "brief_assist", 30, 60);
      const briefSchema = object({
        title: string2(),
        description: string2(),
        specialty: string2()
      });
      try {
        const out = await ctx.inference.complete(`Eres KYVA BRIEF, un asistente que convierte la informaci\xF3n de un cliente en una solicitud de servicio clara y profesional que los profesionales puedan cotizar. ` + `Redacta en ${args.lang === "en" ? "ingl\xE9s" : "espa\xF1ol"}. ` + `title: un t\xEDtulo breve y concreto (m\xE1ximo 120 caracteres) que empiece describiendo la necesidad. ` + `description: un texto estructurado con p\xE1rrafos cortos que incluya, solo si el cliente los dio: la situaci\xF3n, los objetivos, los entregables esperados, los requisitos y la fecha deseada. No inventes datos que el cliente no proporcion\xF3. ` + `specialty: la especialidad m\xE1s adecuada en 2-4 palabras (vac\xEDo si no es clara). ` + `Datos del cliente \u2014 descripci\xF3n: ${args.description}. Objetivos: ${args.objectives || "(no indicados)"}. ` + `Entregables: ${args.deliverables || "(no indicados)"}. Requisitos: ${args.requirements || "(no indicados)"}. ` + `Ubicaci\xF3n: ${args.location || "(no indicada)"}. Fecha deseada: ${args.desiredDate || "(no indicada)"}. Categor\xEDa: ${args.category || "(sin categor\xEDa)"}.`, { schema: briefSchema });
        return {
          title: out.title.slice(0, 160),
          description: out.description.slice(0, 2000),
          specialty: (out.specialty ?? "").slice(0, 80)
        };
      } catch {
        const parts = [args.description];
        if (args.objectives)
          parts.push(`Objetivos: ${args.objectives}`);
        if (args.deliverables)
          parts.push(`Entregables esperados: ${args.deliverables}`);
        if (args.requirements)
          parts.push(`Requisitos: ${args.requirements}`);
        if (args.desiredDate)
          parts.push(`Fecha deseada: ${args.desiredDate}`);
        return {
          title: args.description.slice(0, 120),
          description: parts.join(`

`).slice(0, 2000),
          specialty: ""
        };
      }
    }
  }),
  compareProposals: defineAction({
    description: "KYVA COMPARE: returns up to 4 proposals of one request side by side with the professional's real experience, rating, modality and verification state. Neutral: no paid boosting.",
    request: object({
      userId: number2().int().positive(),
      proposalIds: array(number2().int().positive()).min(2).max(4)
    }),
    response: object({
      items: array(proposalShape.extend({
        experience: number2(),
        rating: number2().nullable(),
        reviewCount: number2(),
        modality: string2(),
        location: string2(),
        identityVerified: boolean2(),
        credentialsReviewed: boolean2(),
        availableNow: boolean2()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(proposals).where(inArray(proposals.id, args.proposalIds));
      if (rows.length !== args.proposalIds.length)
        throw new Error("Algunas propuestas ya no est\xE1n disponibles.");
      const requestIds = new Set(rows.map((r) => r.requestId));
      if (requestIds.size !== 1)
        throw new Error("Solo puedes comparar propuestas de la misma solicitud.");
      const req = (await db.select().from(requests).where(eq(requests.id, rows[0].requestId)).limit(1))[0];
      if (!req || req.clientId !== args.userId)
        throw new Error("Solo el due\xF1o de la solicitud puede comparar sus propuestas.");
      const items = [];
      for (const p of rows) {
        const base = await toProposal(db, p);
        const profRows = await db.select().from(profiles).where(eq(profiles.userId, p.professionalId)).limit(1);
        const prof = profRows[0];
        const { rating, reviewCount } = await ratingFor(db, p.professionalId);
        items.push({
          ...base,
          experience: prof?.yearsExperience ?? 0,
          rating,
          reviewCount,
          modality: prof?.modality ?? "",
          location: prof?.location ?? "",
          identityVerified: prof?.identityVerified ?? false,
          credentialsReviewed: prof?.credentialsReviewed ?? false,
          availableNow: prof ? prof.availabilityStatus === "disponible" : false
        });
      }
      items.sort((a, b) => args.proposalIds.indexOf(a.id) - args.proposalIds.indexOf(b.id));
      return { items };
    }
  }),
  createBooking: defineAction({
    description: "KYVA BOOKING: creates an appointment request with a professional (date, time, duration, modality) and notifies them.",
    request: object({
      clientId: number2().int().positive(),
      professionalId: number2().int().positive(),
      profileId: number2().int().min(0).default(0),
      serviceId: number2().int().min(0).default(0),
      date: string2().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inv\xE1lida"),
      time: string2().trim().regex(/^\d{2}:\d{2}$/, "Hora inv\xE1lida"),
      durationMin: number2().int().min(15).max(480).default(60),
      modality: _enum(["presencial", "remoto"]).default("remoto"),
      note: string2().trim().max(500).default("")
    }),
    response: object({ id: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      if (args.clientId === args.professionalId)
        throw new Error("No puedes reservar una cita contigo mismo.");
      await assertAccountActive(db, args.clientId);
      await enforceRateLimit(db, `user:${args.clientId}`, "create_booking", 30, 60);
      const pro = await db.select().from(users).where(eq(users.id, args.professionalId)).limit(1);
      if (!pro[0])
        throw new Error("Profesional no encontrado.");
      const [b] = await db.insert(bookings).values({
        clientId: args.clientId,
        professionalId: args.professionalId,
        profileId: args.profileId > 0 ? args.profileId : null,
        serviceId: args.serviceId > 0 ? args.serviceId : null,
        date: args.date,
        time: args.time,
        durationMin: args.durationMin,
        modality: args.modality,
        note: args.note,
        status: "pending"
      }).returning({ id: bookings.id });
      await notify(db, args.professionalId, "booking", `Nueva solicitud de cita para el ${args.date} a las ${args.time} (${args.durationMin} min, ${args.modality === "remoto" ? "virtual" : "presencial"}). Conf\xEDrmala en Reservas.`);
      ctx.invalidateQueries();
      return { id: b.id };
    }
  }),
  listBookings: defineAction({
    description: "Lists the user's appointments (as client and as professional) with both parties' names.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      bookings: array(object({
        id: number2(),
        clientId: number2(),
        clientName: string2(),
        professionalId: number2(),
        professionalName: string2(),
        profileId: number2().nullable(),
        date: string2(),
        time: string2(),
        durationMin: number2(),
        modality: string2(),
        note: string2(),
        status: string2(),
        role: string2(),
        createdAt: string2()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(bookings).where(or(eq(bookings.clientId, args.userId), eq(bookings.professionalId, args.userId))).orderBy(desc(bookings.id));
      const out = [];
      for (const b of rows) {
        const client = await db.select().from(users).where(eq(users.id, b.clientId)).limit(1);
        const pro = await db.select().from(users).where(eq(users.id, b.professionalId)).limit(1);
        out.push({
          id: b.id,
          clientId: b.clientId,
          clientName: client[0]?.name ?? "",
          professionalId: b.professionalId,
          professionalName: pro[0]?.name ?? "",
          profileId: b.profileId ?? null,
          date: b.date,
          time: b.time,
          durationMin: b.durationMin,
          modality: b.modality,
          note: b.note,
          status: b.status,
          role: b.clientId === args.userId ? "client" : "professional",
          createdAt: b.createdAt.toISOString()
        });
      }
      return { bookings: out };
    }
  }),
  updateBooking: defineAction({
    description: "Confirms, reschedules or cancels an appointment; the other party is notified (reminder trail).",
    request: object({
      userId: number2().int().positive(),
      bookingId: number2().int().positive(),
      action: _enum(["confirm", "reschedule", "cancel"]),
      date: string2().trim().max(10).default(""),
      time: string2().trim().max(5).default("")
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const rows = await db.select().from(bookings).where(eq(bookings.id, args.bookingId)).limit(1);
      const b = rows[0];
      if (!b || b.clientId !== args.userId && b.professionalId !== args.userId)
        throw new Error("Reserva no encontrada.");
      await assertAccountActive(db, args.userId);
      if (b.status === "cancelled" || b.status === "completed")
        throw new Error("Esta reserva ya est\xE1 cerrada.");
      const otherId = b.clientId === args.userId ? b.professionalId : b.clientId;
      if (args.action === "confirm") {
        if (b.professionalId !== args.userId)
          throw new Error("Solo el profesional puede confirmar la cita.");
        await db.update(bookings).set({ status: "confirmed", updatedAt: new Date }).where(eq(bookings.id, b.id));
        await notify(db, otherId, "booking", `Tu cita del ${b.date} a las ${b.time} fue confirmada. Te recordaremos antes de la sesi\xF3n.`);
      } else if (args.action === "cancel") {
        await db.update(bookings).set({ status: "cancelled", updatedAt: new Date }).where(eq(bookings.id, b.id));
        await notify(db, otherId, "booking", `La cita del ${b.date} a las ${b.time} fue cancelada.`);
      } else {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date) || !/^\d{2}:\d{2}$/.test(args.time)) {
          throw new Error("Para reprogramar indica la nueva fecha y hora.");
        }
        await db.update(bookings).set({ status: "rescheduled", date: args.date, time: args.time, updatedAt: new Date }).where(eq(bookings.id, b.id));
        await notify(db, otherId, "booking", `La cita fue reprogramada al ${args.date} a las ${args.time}.`);
      }
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  getWorkspace: defineAction({
    description: "KYVA WORKSPACE: tasks, deliverables and status history of one contract, for its client and professional.",
    request: object({
      userId: number2().int().positive(),
      contractId: number2().int().positive()
    }),
    response: object({
      tasks: array(object({
        id: number2(),
        title: string2(),
        done: boolean2(),
        authorId: number2(),
        createdAt: string2()
      })),
      deliverables: array(object({
        id: number2(),
        title: string2(),
        note: string2(),
        status: string2(),
        authorId: number2(),
        createdAt: string2()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const c = (await db.select().from(contracts).where(eq(contracts.id, args.contractId)).limit(1))[0];
      if (!c || c.clientId !== args.userId && c.professionalId !== args.userId)
        throw new Error("Contrataci\xF3n no encontrada.");
      const tasks = await db.select().from(projectTasks).where(eq(projectTasks.contractId, c.id)).orderBy(projectTasks.id);
      const delivs = await db.select().from(projectDeliverables).where(eq(projectDeliverables.contractId, c.id)).orderBy(projectDeliverables.id);
      return {
        tasks: tasks.map((t) => ({ id: t.id, title: t.title, done: t.done, authorId: t.authorId, createdAt: t.createdAt.toISOString() })),
        deliverables: delivs.map((d) => ({ id: d.id, title: d.title, note: d.note, status: d.status, authorId: d.authorId, createdAt: d.createdAt.toISOString() }))
      };
    }
  }),
  addProjectTask: defineAction({
    description: "Adds a task to a contract's KYVA WORKSPACE.",
    request: object({
      userId: number2().int().positive(),
      contractId: number2().int().positive(),
      title: string2().trim().min(2).max(200)
    }),
    response: object({ id: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const c = (await db.select().from(contracts).where(eq(contracts.id, args.contractId)).limit(1))[0];
      if (!c || c.clientId !== args.userId && c.professionalId !== args.userId)
        throw new Error("Contrataci\xF3n no encontrada.");
      await assertAccountActive(db, args.userId);
      const [t] = await db.insert(projectTasks).values({ contractId: c.id, authorId: args.userId, title: args.title }).returning({ id: projectTasks.id });
      const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
      await notify(db, otherId, "workspace", `Nueva tarea en \u201C${c.title}\u201D: ${args.title}`);
      ctx.invalidateQueries();
      return { id: t.id };
    }
  }),
  toggleProjectTask: defineAction({
    description: "Marks a workspace task as done or pending.",
    request: object({
      userId: number2().int().positive(),
      taskId: number2().int().positive(),
      done: boolean2()
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const t = (await db.select().from(projectTasks).where(eq(projectTasks.id, args.taskId)).limit(1))[0];
      if (!t)
        throw new Error("Tarea no encontrada.");
      const c = (await db.select().from(contracts).where(eq(contracts.id, t.contractId)).limit(1))[0];
      if (!c || c.clientId !== args.userId && c.professionalId !== args.userId)
        throw new Error("Contrataci\xF3n no encontrada.");
      await assertAccountActive(db, args.userId);
      await db.update(projectTasks).set({ done: args.done }).where(eq(projectTasks.id, t.id));
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  addProjectDeliverable: defineAction({
    description: "Registers a deliverable in a contract's KYVA WORKSPACE (professional delivers, client approves or requests changes).",
    request: object({
      userId: number2().int().positive(),
      contractId: number2().int().positive(),
      title: string2().trim().min(2).max(200),
      note: string2().trim().max(600).default("")
    }),
    response: object({ id: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const c = (await db.select().from(contracts).where(eq(contracts.id, args.contractId)).limit(1))[0];
      if (!c || c.clientId !== args.userId && c.professionalId !== args.userId)
        throw new Error("Contrataci\xF3n no encontrada.");
      await assertAccountActive(db, args.userId);
      const [d] = await db.insert(projectDeliverables).values({ contractId: c.id, authorId: args.userId, title: args.title, note: args.note, status: "delivered" }).returning({ id: projectDeliverables.id });
      const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
      await notify(db, otherId, "workspace", `Nuevo entregable en \u201C${c.title}\u201D: ${args.title}. Rev\xEDsalo en el espacio de trabajo.`);
      ctx.invalidateQueries();
      return { id: d.id };
    }
  }),
  setDeliverableStatus: defineAction({
    description: "Client approves a workspace deliverable or requests changes on it.",
    request: object({
      userId: number2().int().positive(),
      deliverableId: number2().int().positive(),
      status: _enum(["approved", "changes_requested"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const d = (await db.select().from(projectDeliverables).where(eq(projectDeliverables.id, args.deliverableId)).limit(1))[0];
      if (!d)
        throw new Error("Entregable no encontrado.");
      const c = (await db.select().from(contracts).where(eq(contracts.id, d.contractId)).limit(1))[0];
      if (!c || c.clientId !== args.userId)
        throw new Error("Solo el cliente puede aprobar entregables.");
      await assertAccountActive(db, args.userId);
      await db.update(projectDeliverables).set({ status: args.status, updatedAt: new Date }).where(eq(projectDeliverables.id, d.id));
      await notify(db, c.professionalId, "workspace", args.status === "approved" ? `El cliente aprob\xF3 el entregable \u201C${d.title}\u201D de \u201C${c.title}\u201D.` : `El cliente pidi\xF3 cambios en el entregable \u201C${d.title}\u201D de \u201C${c.title}\u201D.`);
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  createDispute: defineAction({
    description: "KYVA RESOLVE: opens a dispute case on a contract with reason and evidence; the contract moves to disputed and the other party is notified.",
    request: object({
      userId: number2().int().positive(),
      contractId: number2().int().positive(),
      reason: string2().trim().min(10).max(1200),
      evidence: string2().trim().max(1200).default("")
    }),
    response: object({ id: number2() }),
    async handler(ctx, args) {
      const db = ctx.db();
      const c = (await db.select().from(contracts).where(eq(contracts.id, args.contractId)).limit(1))[0];
      if (!c || c.clientId !== args.userId && c.professionalId !== args.userId)
        throw new Error("Contrataci\xF3n no encontrada.");
      await assertAccountActive(db, args.userId);
      if (!["paid", "in_progress", "delivered", "completed", "refund_requested"].includes(c.status)) {
        throw new Error("Esta contrataci\xF3n no admite una disputa en su estado actual.");
      }
      const [d] = await db.insert(disputes).values({ contractId: c.id, reporterId: args.userId, reason: args.reason, evidence: args.evidence, status: "open" }).returning({ id: disputes.id });
      await db.update(contracts).set({ status: "disputed", updatedAt: new Date }).where(eq(contracts.id, c.id));
      const otherId = c.clientId === args.userId ? c.professionalId : c.clientId;
      await notify(db, otherId, "dispute", `Se abri\xF3 un caso KYVA RESOLVE en \u201C${c.title}\u201D. El equipo KYVA revisar\xE1 los acuerdos y el historial.`);
      ctx.invalidateQueries();
      return { id: d.id };
    }
  }),
  listDisputes: defineAction({
    description: "Lists the dispute cases on contracts where the user takes part, with their status and resolution.",
    request: object({ userId: number2().int().positive() }),
    response: object({
      disputes: array(object({
        id: number2(),
        contractId: number2(),
        contractTitle: string2(),
        reporterId: number2(),
        mine: boolean2(),
        reason: string2(),
        evidence: string2(),
        status: string2(),
        resolution: string2(),
        createdAt: string2()
      }))
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const myContracts = await db.select().from(contracts).where(or(eq(contracts.clientId, args.userId), eq(contracts.professionalId, args.userId)));
      if (myContracts.length === 0)
        return { disputes: [] };
      const rows = await db.select().from(disputes).where(inArray(disputes.contractId, myContracts.map((c) => c.id))).orderBy(desc(disputes.id));
      return {
        disputes: rows.map((d) => ({
          id: d.id,
          contractId: d.contractId,
          contractTitle: myContracts.find((c) => c.id === d.contractId)?.title ?? "",
          reporterId: d.reporterId,
          mine: d.reporterId === args.userId,
          reason: d.reason,
          evidence: d.evidence,
          status: d.status,
          resolution: d.resolution,
          createdAt: d.createdAt.toISOString()
        }))
      };
    }
  }),
  adminResolveDispute: defineAction({
    description: "KYVA ADMIN resolves a KYVA RESOLVE dispute case with a written resolution; both parties are notified.",
    request: object({
      adminId: number2().int().positive(),
      disputeId: number2().int().positive(),
      resolution: string2().trim().min(5).max(1200)
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const d = (await db.select().from(disputes).where(eq(disputes.id, args.disputeId)).limit(1))[0];
      if (!d)
        throw new Error("Caso no encontrado.");
      await db.update(disputes).set({ status: "resolved", resolution: args.resolution, updatedAt: new Date }).where(eq(disputes.id, d.id));
      const c = (await db.select().from(contracts).where(eq(contracts.id, d.contractId)).limit(1))[0];
      if (c) {
        await notify(db, c.clientId, "dispute", `KYVA RESOLVE emiti\xF3 una resoluci\xF3n en \u201C${c.title}\u201D: ${args.resolution}`);
        await notify(db, c.professionalId, "dispute", `KYVA RESOLVE emiti\xF3 una resoluci\xF3n en \u201C${c.title}\u201D: ${args.resolution}`);
      }
      ctx.invalidateQueries();
      return { ok: true };
    }
  }),
  adminResolveRefund: defineAction({
    description: "KYVA ADMIN approves or rejects a requested contract refund. Approval reverses the test payment in full (100% back to the client, the 5% commission and the 95% professional net reversed, contract marked refunded); rejection restores the contract's previous status. Both parties are notified with the breakdown.",
    request: object({
      adminId: number2().int().positive(),
      contractId: number2().int().positive(),
      decision: _enum(["approved", "rejected"]),
      note: string2().trim().min(3).max(600)
    }),
    response: refundResolutionResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const c = (await db.select().from(contracts).where(eq(contracts.id, args.contractId)).limit(1))[0];
      if (!c)
        throw new Error("Contrataci\xF3n no encontrada.");
      if (c.status !== "refund_requested")
        throw new Error("Esta contrataci\xF3n no tiene un reembolso en revisi\xF3n.");
      const money = (n) => `$${n.toLocaleString("es-MX")} MXN`;
      if (args.decision === "rejected") {
        const restore = ["paid", "in_progress", "delivered"].includes(c.refundFromStatus) ? c.refundFromStatus : "paid";
        await db.update(contracts).set({ status: restore, refundFromStatus: "", updatedAt: new Date }).where(eq(contracts.id, c.id));
        await notify(db, c.clientId, "payment", `KYVA revis\xF3 tu solicitud de reembolso de \u201C${c.title}\u201D y no procedi\xF3: ${args.note} La contrataci\xF3n contin\xFAa en su estado anterior y no se movi\xF3 dinero. Si no est\xE1s de acuerdo, puedes abrir una disputa en KYVA RESOLVE.`);
        await notify(db, c.professionalId, "payment", `KYVA revis\xF3 la solicitud de reembolso de \u201C${c.title}\u201D y no procedi\xF3: ${args.note} La contrataci\xF3n contin\xFAa sin cambios y tu liquidaci\xF3n se mantiene.`);
        ctx.invalidateQueries();
        return { ok: true, decision: "rejected", refundedAmount: 0, commissionReversed: 0, proNetReversed: 0 };
      }
      const pay = (await db.select().from(payments).where(and(eq(payments.contractId, c.id), eq(payments.kind, "service"), eq(payments.status, "confirmed_test"))).limit(1))[0];
      if (!pay)
        throw new Error("No hay un pago confirmado que reembolsar en esta contrataci\xF3n.");
      const eff = pay.commissionMxn > 0 || pay.proNetMxn > 0 ? { commission: pay.commissionMxn, proNet: pay.proNetMxn } : splitServicePayment(pay.amount);
      await db.batch([
        db.update(payments).set({ status: "refunded_test" }).where(eq(payments.id, pay.id)),
        db.update(contracts).set({ status: "refunded", refundFromStatus: "", updatedAt: new Date }).where(eq(contracts.id, c.id)),
        db.update(payouts).set({ status: "reversed", updatedAt: new Date }).where(eq(payouts.paymentId, pay.id))
      ]);
      await notify(db, c.clientId, "payment", `Reembolso aprobado y ejecutado (entorno de pruebas) en \u201C${c.title}\u201D: se te devolvi\xF3 el 100% del cargo, ${money(pay.amount)}, a tu m\xE9todo de pago original. Comprobante ${pay.reference}. KYVA no retuvo comisi\xF3n en este reembolso porque la contrataci\xF3n no se complet\xF3. Motivo registrado: ${args.note}`);
      await notify(db, c.professionalId, "payment", `Reembolso ejecutado (entorno de pruebas) en \u201C${c.title}\u201D: se devolvieron ${money(pay.amount)} al cliente y se revirti\xF3 tu liquidaci\xF3n neta de ${money(eff.proNet)} (95%); la comisi\xF3n KYVA de ${money(eff.commission)} (5%) tambi\xE9n se devolvi\xF3, porque KYVA solo conserva su comisi\xF3n en contrataciones completadas. Motivo registrado: ${args.note}`);
      ctx.invalidateQueries();
      return { ok: true, decision: "approved", refundedAmount: pay.amount, commissionReversed: eff.commission, proNetReversed: eff.proNet };
    }
  }),
  supportInfo: defineAction({
    description: "Public support wall: the sponsorship tiers with their monthly prices, the active sponsors KYVA ADMIN has approved, recent public donors, and real transparency totals (donations received, active sponsors and collaborators).",
    request: object({}),
    response: object({
      tiers: array(object({ id: string2(), priceMxn: number2() })),
      sponsors: array(object({ id: number2(), name: string2(), organization: string2(), tier: string2() })),
      donors: array(object({ name: string2(), amountMxn: number2() })),
      totals: object({
        donationsTotalMxn: number2(),
        donationsCount: number2(),
        activeSponsors: number2(),
        activeCollaborators: number2()
      })
    }),
    async handler(ctx) {
      const db = ctx.db();
      const rows = await db.select().from(supportEntries).orderBy(desc(supportEntries.id));
      const sponsors = rows.filter((r) => r.kind === "sponsorship" && r.status === "active");
      const donations = rows.filter((r) => r.kind === "donation" && r.status === "completed");
      return {
        tiers: Object.entries(SPONSOR_TIERS).map(([id, priceMxn]) => ({ id, priceMxn })),
        sponsors: sponsors.map((r) => ({
          id: r.id,
          name: r.name,
          organization: r.organization,
          tier: r.tier
        })),
        donors: donations.filter((r) => r.donorPublic).slice(0, 12).map((r) => ({ name: r.name, amountMxn: r.amountMxn })),
        totals: {
          donationsTotalMxn: donations.reduce((s, r) => s + r.amountMxn, 0),
          donationsCount: donations.length,
          activeSponsors: sponsors.length,
          activeCollaborators: rows.filter((r) => r.kind === "collaboration" && r.status === "active").length
        }
      };
    }
  }),
  submitSupport: defineAction({
    description: "The public door for backing KYVA: a sponsorship or collaboration inquiry (KYVA ADMIN reviews it before anything is published) or a voluntary one-time donation recorded at once through KYVA PAY in clearly labeled test mode. Honeypot-guarded and rate-limited.",
    request: object({
      kind: _enum(["sponsorship", "collaboration", "donation"]),
      name: string2().trim().min(2).max(120),
      email: string2().trim().max(160).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Correo electr\xF3nico no v\xE1lido."),
      organization: string2().trim().max(120).default(""),
      tier: _enum(["aliado", "impulsor", "principal", "none"]).default("none"),
      amountMxn: number2().int().min(0).max(1e6).default(0),
      message: string2().trim().max(1500).default(""),
      donorPublic: boolean2().default(true),
      website: string2().max(200).default("")
    }),
    response: supportSubmitResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      if (args.website.trim() !== "") {
        await db.insert(securityEvents).values({ email: args.email.toLowerCase(), kind: "honeypot" });
        throw new Error("No pudimos registrar tu solicitud. Int\xE9ntalo de nuevo.");
      }
      await enforceRateLimit(db, `email:${args.email.toLowerCase()}`, "support_submit", 5, 60);
      await enforceRateLimit(db, "global:support", "support_submit", 120, 60);
      let tier = "";
      let amountMxn = 0;
      let status = "pending";
      let reference = "";
      if (args.kind === "sponsorship") {
        if (args.tier !== "aliado" && args.tier !== "impulsor" && args.tier !== "principal") {
          throw new Error("Elige un nivel de patrocinio.");
        }
        tier = args.tier;
        amountMxn = SPONSOR_TIERS[args.tier] ?? 0;
      } else if (args.kind === "donation") {
        if (args.amountMxn < 10)
          throw new Error("El monto m\xEDnimo de una donaci\xF3n es $10 MXN.");
        amountMxn = args.amountMxn;
        status = "completed";
        reference = ref("KYVA-DONATE");
      }
      await db.insert(supportEntries).values({
        kind: args.kind,
        name: args.name,
        email: args.email,
        organization: args.organization,
        tier,
        amountMxn,
        message: args.message,
        donorPublic: args.donorPublic,
        status,
        reference
      });
      const admins = await db.select().from(users).where(eq(users.accountType, "admin"));
      const note = args.kind === "donation" ? `Nueva donaci\xF3n voluntaria de ${amountMxn.toLocaleString("es-MX")} MXN de ${args.name} (KYVA PAY, modo de pruebas, comprobante ${reference}).` : args.kind === "sponsorship" ? `Nueva solicitud de patrocinio (${tier}, ${amountMxn.toLocaleString("es-MX")} MXN/mes): ${args.name}${args.organization ? ` \xB7 ${args.organization}` : ""}. Rev\xEDsala en KYVA ADMIN \u2192 Patrocinios y colaboraciones.` : `Nueva propuesta de colaboraci\xF3n de ${args.name}${args.organization ? ` \xB7 ${args.organization}` : ""}. Rev\xEDsala en KYVA ADMIN \u2192 Patrocinios y colaboraciones.`;
      for (const a of admins)
        await notify(db, a.id, "support", note);
      ctx.invalidateQueries();
      return { ok: true, reference, status };
    }
  }),
  adminSupport: defineAction({
    description: "KYVA ADMIN: every sponsorship, collaboration and donation entry with its status, plus support totals, to supervise the program. Admin accounts only.",
    request: object({ adminId: number2().int().positive() }),
    response: object({
      entries: array(object({
        id: number2(),
        kind: string2(),
        name: string2(),
        email: string2(),
        organization: string2(),
        tier: string2(),
        amountMxn: number2(),
        message: string2(),
        donorPublic: boolean2(),
        status: string2(),
        reference: string2(),
        createdAt: string2()
      })),
      totals: object({
        pending: number2(),
        activeSponsors: number2(),
        activeCollaborators: number2(),
        donationsTotalMxn: number2(),
        donationsCount: number2(),
        sponsorshipMrrMxn: number2()
      })
    }),
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const rows = await db.select().from(supportEntries).orderBy(desc(supportEntries.id));
      const donations = rows.filter((r) => r.kind === "donation" && r.status === "completed");
      const activeSponsors = rows.filter((r) => r.kind === "sponsorship" && r.status === "active");
      return {
        entries: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          name: r.name,
          email: r.email,
          organization: r.organization,
          tier: r.tier,
          amountMxn: r.amountMxn,
          message: r.message,
          donorPublic: r.donorPublic,
          status: r.status,
          reference: r.reference,
          createdAt: r.createdAt.toISOString()
        })),
        totals: {
          pending: rows.filter((r) => r.status === "pending").length,
          activeSponsors: activeSponsors.length,
          activeCollaborators: rows.filter((r) => r.kind === "collaboration" && r.status === "active").length,
          donationsTotalMxn: donations.reduce((s, r) => s + r.amountMxn, 0),
          donationsCount: donations.length,
          sponsorshipMrrMxn: activeSponsors.reduce((s, r) => s + r.amountMxn, 0)
        }
      };
    }
  }),
  adminSetSupportStatus: defineAction({
    description: "KYVA ADMIN approves (activates), declines or closes a sponsorship/collaboration entry; only active sponsors appear on the public wall. Admin accounts only.",
    request: object({
      adminId: number2().int().positive(),
      entryId: number2().int().positive(),
      status: _enum(["pending", "active", "declined", "completed"])
    }),
    response: okResponse,
    async handler(ctx, args) {
      const db = ctx.db();
      const admin = await db.select().from(users).where(eq(users.id, args.adminId)).limit(1);
      if (!admin[0] || admin[0].accountType !== "admin")
        throw new Error("Acceso restringido a KYVA ADMIN.");
      const entry = (await db.select().from(supportEntries).where(eq(supportEntries.id, args.entryId)).limit(1))[0];
      if (!entry)
        throw new Error("Registro no encontrado.");
      if (entry.kind === "donation")
        throw new Error("Las donaciones ya est\xE1n confirmadas y no cambian de estado.");
      await db.update(supportEntries).set({ status: args.status, updatedAt: new Date }).where(eq(supportEntries.id, entry.id));
      ctx.invalidateQueries();
      return { ok: true };
    }
  })
};
export {
  Actions,
  ensureCatalogSeed
};
