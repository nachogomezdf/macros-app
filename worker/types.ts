import type { Database } from "./db/client";

/** Tipos de contexto de Hono para toda la API. */
export interface AppEnv {
  Bindings: Env;
  Variables: {
    db: Database;
    userId: string;
    /** Cómo se autenticó: cookie de sesión o contraseña de aplicación. */
    authVia: "session" | "app_password";
  };
}
