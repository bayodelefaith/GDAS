import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ApiError } from '@/lib/api-client';

interface Ctx {
  errors: Record<string, string>;
  register: (name: string, inputId: string) => () => void;
  inline: Set<string>;
}

const FormErrorsContext = createContext<Ctx | null>(null);
const NONE = new Set<string>();

/**
 * Wrap a form in this and pass the save's error: each problem the server found is shown under its own field (any
 * <Field name="…"> whose name matches the API's field path), the first such field gets the focus, and the summary at
 * the top (ErrorNote) lists only what has no field of its own. Fields' own client checks still show as before.
 */
export function FormErrors({ error, children }: { error: unknown; children: ReactNode }) {
  const errors = useMemo(() => (error instanceof ApiError ? error.fieldErrors : {}), [error]);
  const fields = useRef(new Map<string, string>());
  const [inline, setInline] = useState<Set<string>>(NONE);
  const register = useCallback((name: string, inputId: string) => {
    fields.current.set(name, inputId);
    setInline(new Set(fields.current.keys()));
    return () => {
      fields.current.delete(name);
      setInline(new Set(fields.current.keys()));
    };
  }, []);

  // Take the person straight to the first thing to fix.
  useEffect(() => {
    const first = [...fields.current.entries()].find(([name]) => errors[name]);
    if (first) document.getElementById(first[1])?.focus();
  }, [errors]);

  const value = useMemo(() => ({ errors, register, inline }), [errors, register, inline]);
  return <FormErrorsContext.Provider value={value}>{children}</FormErrorsContext.Provider>;
}

/** The server's message for this field, if any, and registers the field so the summary does not repeat it. */
export function useServerFieldError(name: string | undefined, inputId: string): string | undefined {
  const ctx = useContext(FormErrorsContext);
  const register = ctx?.register;
  useEffect(() => {
    if (!register || !name) return;
    return register(name, inputId);
  }, [register, name, inputId]);
  return name && ctx ? ctx.errors[name] : undefined;
}

/** Field paths already shown beside their fields, for the summary to leave out. */
export function useInlineFields(): Set<string> {
  return useContext(FormErrorsContext)?.inline ?? NONE;
}
