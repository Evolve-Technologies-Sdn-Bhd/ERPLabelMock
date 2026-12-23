import { Check, ChevronRight, Copy, FileQuestion, LayoutGrid, Lock, RefreshCw, TriangleAlert, WifiOff, type LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { isRouteErrorResponse, useRouteError } from "react-router";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui";
import { MODULES_PATH } from "@/config/navigation";
import { cn } from "@/lib/utils";

const TONES = {
  danger: "bg-danger-soft text-danger",
  warning: "bg-warning-soft text-warning",
  neutral: "bg-neutral-soft text-muted",
};

/** One look for every page that can't be shown: error, no access, not found. */
export function StatusPage({
  icon: Icon,
  tone = "neutral",
  title,
  description,
  actions,
  children,
}: {
  icon: LucideIcon;
  tone?: keyof typeof TONES;
  title: string;
  description: ReactNode;
  actions: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col items-center px-2 py-12 text-center sm:py-20">
      <span className={cn("mb-6 grid size-16 place-items-center rounded-2xl", TONES[tone])}>
        <Icon className="size-8" strokeWidth={1.75} aria-hidden />
      </span>
      <h1 className="font-display text-2xl leading-tight font-semibold tracking-[-0.02em] text-balance sm:text-3xl">{title}</h1>
      <div className="mt-3 text-sm leading-relaxed text-pretty break-words text-muted">{description}</div>
      <div className="mt-8 flex flex-wrap justify-center gap-2">{actions}</div>
      {children}
    </div>
  );
}

/** A full page load on purpose: it also works when the app itself is what failed, and from inside a journey. */
export function HomeButton({ handheld, primary }: { handheld?: boolean; primary?: boolean }) {
  return (
    <Button
      variant={primary ? "primary" : "secondary"}
      icon={<LayoutGrid className="size-4" />}
      onClick={() => window.location.assign(handheld ? "/hh?home=1" : MODULES_PATH)}
    >
      Go to Modules
    </Button>
  );
}

/** A page's code could not be fetched: a new version was installed while the app was open, or the network dropped. */
const LOAD_FAILED = /dynamically imported module|importing a module script failed|unable to preload css/i;

function describe(error: unknown) {
  if (isRouteErrorResponse(error)) return { message: `${error.status} ${error.statusText}`.trim(), stack: "" };
  if (error instanceof Error) return { message: `${error.name}: ${error.message}`, stack: error.stack ?? "" };
  return { message: String(error), stack: "" };
}

function TechnicalDetails({ message, stack }: { message: string; stack: string }) {
  const [at] = useState(() => new Date());
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  // Chrome repeats the message as the first line of the stack; other browsers don't.
  const trace = stack.startsWith(message) ? stack : [message, stack].filter(Boolean).join("\n");
  const page = window.location.pathname + window.location.search;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`Page: ${page}\nTime: ${at.toISOString()}\nBrowser: ${navigator.userAgent}\n\n${trace}`);
      setCopied("yes");
    } catch {
      setCopied("failed"); // no clipboard on a plain http address: the text can still be selected
    }
  };
  return (
    <details className="group mt-10 w-full overflow-hidden rounded-box border border-line text-left">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90 motion-reduce:transition-none" />
        Technical details
      </summary>
      <div className="border-t border-line bg-surface-2 p-4">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
          <dt className="text-muted">Page</dt>
          <dd className="break-all">{page}</dd>
          <dt className="text-muted">Time</dt>
          <dd>{at.toLocaleString("en-GB")}</dd>
        </dl>
        <pre tabIndex={0} aria-label="Error text" className="mt-3 max-h-56 overflow-auto rounded-field border border-line bg-surface p-3 font-mono text-xs leading-relaxed">
          {trace}
        </pre>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button size="sm" icon={copied === "yes" ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => void copy()}>
            {copied === "yes" ? "Copied" : "Copy details"}
          </Button>
          <p role="status" className="text-xs text-muted">
            {copied === "failed" ? "Could not copy. Select the text above instead." : "Send this to your system administrator."}
          </p>
        </div>
      </div>
    </details>
  );
}

/** Shown in place of a page that failed. The menu and header around it keep working. */
export function ErrorPage({ handheld }: { handheld?: boolean }) {
  const error = useRouteError();
  const { message, stack } = describe(error);
  const loadFailed = LOAD_FAILED.test(message);
  return (
    <div role="alert">
      <StatusPage
        icon={loadFailed ? WifiOff : TriangleAlert}
        tone={loadFailed ? "warning" : "danger"}
        title={loadFailed ? "This page could not be loaded" : "Something went wrong on this page"}
        description={
          loadFailed
            ? "The connection may have dropped, or the system was updated while you had it open. Check your connection, then reload the page."
            : "Work you already saved is not affected. Anything you typed here and had not saved may need to be entered again. Reload the page; if it happens again, tell your system administrator."
        }
        actions={
          <>
            <Button variant="primary" icon={<RefreshCw className="size-4" />} onClick={() => window.location.reload()}>
              Reload page
            </Button>
            <HomeButton handheld={handheld} />
          </>
        }
      >
        <TechnicalDetails message={message} stack={stack} />
      </StatusPage>
    </div>
  );
}

/** The same outside the app shell: sign-in, the handheld shell, or the shell itself failed. */
export function FullErrorPage() {
  const handheld = /^\/hh(\/|$)/.test(window.location.pathname);
  useEffect(() => {
    if (handheld) return;
    document.documentElement.dataset.module = "mes";
    return () => void delete document.documentElement.dataset.module;
  }, [handheld]);
  return (
    <div className="shell flex min-h-full p-2">
      <main className="shell-page flex min-w-0 flex-1 flex-col px-5 py-6">
        <Logo className="h-9 self-start" />
        <div className="my-auto">
          <ErrorPage handheld={handheld} />
        </div>
      </main>
    </div>
  );
}

export function ForbiddenPage() {
  return (
    <StatusPage
      icon={Lock}
      title="You don't have access to this page"
      description="Ask a system administrator if you need it for your work."
      actions={<HomeButton primary />}
    />
  );
}

export function NotFoundPage() {
  return (
    <StatusPage
      icon={FileQuestion}
      title="Page not found"
      description={
        <>
          <p>The address may be mistyped, or the page has moved.</p>
          <p className="mt-2 font-mono text-xs break-all">{window.location.pathname}</p>
        </>
      }
      actions={<HomeButton primary />}
    />
  );
}
