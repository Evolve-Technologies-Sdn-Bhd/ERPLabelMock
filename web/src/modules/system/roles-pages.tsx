import { Lock, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { DataTable, ErrorState, LoadingState, PageHeader, Tabs, type Column } from "@/components/common";
import { Badge, Button, Card, Checkbox, Dialog, Field, Input, Textarea } from "@/components/ui";
import { SHOW_CUSTOMER_APPROVAL, SHOW_SAMPLE } from "@/config/features";
import { api, ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/utils";
import { useAuth } from "@/stores/auth";
import { useToast } from "@/stores/toast";
import { useApiMutation, usePermissionCatalog, useRole, useRoles, type PermissionDef, type RoleDetail, type RoleRow } from "./api";

/** The menus, named as on screen, in the order of the catalog. */
const MODULE_LABELS: Record<string, string> = {
  core: "Core",
  bom: "Master Card",
  planning: "Planning",
  material: "Material",
  shopfloor: "Shopfloor",
  qc: "QC",
  sample: "Sample",
  reports: "Reports",
  handheld: "Handheld",
  sales: "Sales",
  wms: "WMS",
  system: "Configuration",
};
const HANDHELD = "handheld";
const HANDHELD_SIGN_IN = "shopfloor.handheld";
/** One tick box: the same permission can stand on its own tab and on the Handheld tab. */
interface Item {
  key: string;
  label: string;
}
interface ModuleTab {
  id: string;
  label: string;
  areas: [string, Item[]][];
  items: Item[];
}

/** Functions hidden for now stay out (config/features.ts). */
const onScreen = (catalog: PermissionDef[]) => catalog.filter((p) => (SHOW_SAMPLE || p.module !== "sample") && (SHOW_CUSTOMER_APPROVAL || p.area !== "Customer Approval"));

/** Module -> page -> what is allowed. */
function moduleTabs(catalog: PermissionDef[]): ModuleTab[] {
  const shown = onScreen(catalog);
  return [...new Set(shown.map((p) => p.module))].map((id) => {
    const areas = new Map<string, Item[]>();
    const add = (area: string, item: Item) => areas.set(area, [...(areas.get(area) ?? []), item]);
    for (const p of shown) if (p.module === id) add(p.area, { key: p.key, label: p.description });
    if (id === HANDHELD) for (const p of shown) if (p.handheld) add(p.handheld[0], { key: p.key, label: p.handheld[1] });
    return { id, label: MODULE_LABELS[id] ?? id, areas: [...areas], items: [...areas.values()].flat() };
  });
}
const ADMIN = "ADMINISTRATOR";

export function RolesPage() {
  const roles = useRoles();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const columns: Column<RoleRow>[] = [
    {
      key: "name",
      header: "Role",
      cell: (r) => (
        <div>
          <p className="font-medium">{r.name}</p>
          <p className="text-xs text-muted">{r.description}</p>
        </div>
      ),
    },
    { key: "type", header: "Type", hideOnMobile: true, cell: (r) => (r.isSystem ? <Badge tone="info">Template</Badge> : <Badge>Custom</Badge>) },
    { key: "perms", header: "Permissions", cell: (r) => r.permissionCount },
    { key: "users", header: "Users", cell: (r) => r.userCount },
    { key: "status", header: "Status", cell: (r) => <Badge tone={r.isActive ? "success" : "neutral"}>{r.isActive ? "Active" : "Inactive"}</Badge> },
    { key: "updated", header: "Updated", hideOnMobile: true, cell: (r) => <span className="text-muted">{formatDateTime(r.updatedAt)}</span> },
  ];
  return (
    <>
      <PageHeader
        title="Roles & Permissions"
        description="What each role may see and do. Adjust them to match how the factory works."
        crumbs={[{ label: "System" }, { label: "Roles & Permissions" }]}
        actions={
          can("system.roles.create") && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
              New role
            </Button>
          )
        }
      />
      <DataTable
        tools
        columns={columns}
        rows={roles.data}
        rowKey={(r) => r.id}
        loading={roles.isPending}
        error={roles.error}
        onRetry={() => void roles.refetch()}
        onRowClick={(r) => navigate(`/system/roles/${r.id}`)}
      />
      {creating && <CreateRoleDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function CreateRoleDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState({ code: "", name: "", description: "" });
  const [error, setError] = useState<ApiError | null>(null);
  const { session } = useAuth();
  const catalog = usePermissionCatalog();
  /** A new role starts with everything ticked (user request 2026-12-28), as far as the user holds it: only that can be given. */
  const everything = useMemo(() => {
    const mine = new Set(session?.permissions ?? []);
    return onScreen(catalog.data ?? []).map((p) => p.key).filter((k) => mine.has(k));
  }, [catalog.data, session]);
  const m = useApiMutation((v: typeof form) => api.post<RoleDetail>("/roles", { ...v, permissions: everything }), [["roles"]]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate(form, {
      onSuccess: (role) => {
        toast.success(`Role ${role.name} created with everything ticked. Untick what it does not use.`);
        navigate(`/system/roles/${role.id}`);
      },
      onError: (err) => (err instanceof ApiError && err.issues.length ? setError(err) : toast.error(err)),
    });
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title="New role"
      description="It starts with everything ticked. Untick what it does not use before you give it to a user."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="role-form" loading={m.isPending} disabled={!catalog.data}>
            Create role
          </Button>
        </>
      }
    >
      <form id="role-form" onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Code" required hint="Upper-case, e.g. SHIFT_LEADER. Can't be changed later." error={error?.field("code")}>
          {(p) => <Input {...p} value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} />}
        </Field>
        <Field label="Name" required error={error?.field("name")}>
          {(p) => <Input {...p} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />}
        </Field>
        <Field label="Description" error={error?.field("description")}>
          {(p) => <Textarea {...p} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />}
        </Field>
      </form>
    </Dialog>
  );
}

export function RoleDetailPage() {
  const { id = "" } = useParams();
  const role = useRole(id);
  const catalog = usePermissionCatalog();
  if (role.isPending || catalog.isPending) return <LoadingState />;
  if (role.error || catalog.error) return <ErrorState error={role.error ?? catalog.error} onRetry={() => void role.refetch()} />;
  return <RoleEditor key={role.data.id + role.dataUpdatedAt} role={role.data} catalog={catalog.data} />;
}

function RoleEditor({ role, catalog }: { role: RoleDetail; catalog: PermissionDef[] }) {
  const { can, session } = useAuth();
  const toast = useToast();
  const isAdmin = role.code === ADMIN;
  const mine = useMemo(() => new Set(session?.permissions ?? []), [session]);
  const editable = can("system.roles.manage") && !isAdmin;
  const [selected, setSelected] = useState(() => new Set(role.permissions));
  const [meta, setMeta] = useState({ name: role.name, description: role.description ?? "" });
  const [reviewing, setReviewing] = useState(false);

  const original = useMemo(() => new Set(role.permissions), [role.permissions]);
  const added = [...selected].filter((k) => !original.has(k));
  const removed = [...original].filter((k) => !selected.has(k));
  const metaChanged = meta.name !== role.name || meta.description !== (role.description ?? "");
  const dirty = added.length > 0 || removed.length > 0 || metaChanged;

  const tabs = useMemo(() => moduleTabs(catalog), [catalog]);
  const [tabId, setTabId] = useState(tabs[0]?.id ?? "");
  const tab = tabs.find((x) => x.id === tabId) ?? tabs[0];
  const byKey = useMemo(() => new Map(catalog.map((p) => [p.key, p])), [catalog]);

  const save = useApiMutation(
    () => api.patch(`/roles/${role.id}`, { name: meta.name, description: meta.description || null, permissions: [...selected] }),
    [["roles"], ["auth", "me"]],
  );
  const toggleActive = useApiMutation(() => api.patch(`/roles/${role.id}`, { isActive: !role.isActive }), [["roles"], ["auth", "me"]]);

  const name = (key: string) => {
    const p = byKey.get(key);
    return p ? `${MODULE_LABELS[p.module] ?? p.module}, ${p.area}: ${p.description}` : key;
  };
  /** Only what the user holds can be given (the server checks it too). */
  const locked = (key: string) => !editable || (!mine.has(key) && !selected.has(key));
  const set = (keys: string[], on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      for (const k of keys) {
        if (!on) n.delete(k);
        else if (mine.has(k) || original.has(k)) n.add(k);
      }
      return n;
    });
  /** A page has to be seen to be used: ticking an action ticks the View of its page, and on the Handheld tab the sign-in. */
  const toggle = (key: string, on: boolean) => {
    const p = byKey.get(key);
    const view = catalog.find((x) => x.module === p?.module && x.area === p.area && x.key.endsWith(".view"));
    set(on ? [key, ...(view ? [view.key] : []), ...(tab?.id === HANDHELD ? [HANDHELD_SIGN_IN] : [])] : [key], on);
  };
  const open = tab?.items.filter((x) => !locked(x.key)) ?? [];
  const allOn = open.length > 0 && open.every((x) => selected.has(x.key));
  /** Every box of every tab the user may tick. */
  const every = [...new Set(tabs.flatMap((x) => x.items.map((i) => i.key)))].filter((k) => !locked(k));

  return (
    <>
      <PageHeader
        title={role.name}
        description={role.description ?? undefined}
        crumbs={[{ label: "System" }, { label: "Roles & Permissions", to: "/system/roles" }, { label: role.name }]}
        actions={
          !isAdmin && (
            <>
              {can("system.roles.status") && <Button
                variant={role.isActive ? "secondary" : "primary"}
                loading={toggleActive.isPending}
                onClick={() =>
                  toggleActive.mutate(undefined, {
                    onSuccess: () => toast.success(role.isActive ? "Role deactivated: its permissions no longer apply." : "Role activated."),
                    onError: (e) => toast.error(e),
                  })
                }
              >
                {role.isActive ? "Deactivate role" : "Activate role"}
              </Button>}
              {editable && (
                <>
                  <Button disabled={every.every((k) => selected.has(k))} onClick={() => set(every, true)}>
                    Tick everything
                  </Button>
                  <Button variant="primary" disabled={!dirty} onClick={() => setReviewing(true)}>
                    Review & save
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {role.isSystem ? <Badge tone="info">Template role</Badge> : <Badge>Custom role</Badge>}
        <Badge tone={role.isActive ? "success" : "neutral"}>{role.isActive ? "Active" : "Inactive"}</Badge>
        <Badge>{role.userCount} user{role.userCount === 1 ? "" : "s"}</Badge>
        <Link to={`/system/users?roleId=${role.id}`} className="text-xs text-primary hover:underline">
          Show users with this role
        </Link>
      </div>
      {isAdmin && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-4 py-3 text-sm text-muted">
          <Lock className="size-4" /> The Administrator role always holds every permission and can't be changed.
        </div>
      )}
      {editable && (
        <Card className="mb-4" title="Details">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">{(p) => <Input {...p} value={meta.name} onChange={(e) => setMeta((m) => ({ ...m, name: e.target.value }))} />}</Field>
            <Field label="Description">{(p) => <Input {...p} value={meta.description} onChange={(e) => setMeta((m) => ({ ...m, description: e.target.value }))} />}</Field>
          </div>
        </Card>
      )}
      <Tabs
        wrap
        value={tab?.id ?? ""}
        onChange={setTabId}
        tabs={tabs.map((x) => ({
          id: x.id,
          label: (
            <>
              {x.label} <span className="ml-1.5 text-xs text-muted tabular-nums">{x.items.filter((i) => selected.has(i.key)).length}/{x.items.length}</span>
            </>
          ),
        }))}
      />
      {tab && (
        <Card
          title={tab.label}
          actions={
            open.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => set(open.map((x) => x.key), !allOn)}>
                {allOn ? `Untick all of ${tab.label}` : `Tick all of ${tab.label}`}
              </Button>
            )
          }
        >
          {tab.id === HANDHELD && <p className="mb-3 text-sm text-muted">What this role may do on the handheld. Tasks also found in another tab are the same permission: tick it once.</p>}
          <div className="divide-y divide-line">
            {tab.areas.map(([area, items]) => (
              <fieldset key={area} className="grid gap-x-6 gap-y-2 py-3 first:pt-0 last:pb-0 md:grid-cols-[15rem_minmax(0,1fr)]">
                <legend className="sr-only">{area}</legend>
                <p aria-hidden className="text-sm font-medium">{area}</p>
                <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-3">
                  {items.map((x) => (
                    <Checkbox
                      key={x.key}
                      label={x.label}
                      checked={selected.has(x.key)}
                      disabled={locked(x.key)}
                      title={editable && locked(x.key) ? "You don't have this permission yourself, so you can't give it" : undefined}
                      onChange={(e) => toggle(x.key, e.target.checked)}
                    />
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </Card>
      )}
      {reviewing && (
        <Dialog
          open
          onClose={() => setReviewing(false)}
          title={`Save changes to ${role.name}?`}
          description={`Applies immediately to ${role.userCount} user${role.userCount === 1 ? "" : "s"}.`}
          footer={
            <>
              <Button onClick={() => setReviewing(false)}>Back</Button>
              <Button
                variant="primary"
                loading={save.isPending}
                onClick={() =>
                  save.mutate(undefined, {
                    onSuccess: () => {
                      toast.success("Role saved.");
                      setReviewing(false);
                    },
                    onError: (e) => toast.error(e),
                  })
                }
              >
                Save
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-sm">
            {metaChanged && <p>Name or description changed.</p>}
            {added.length > 0 && (
              <div>
                <p className="mb-1 font-medium text-success">Allow ({added.length})</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {added.map((k) => (
                    <li key={k}>{name(k)}</li>
                  ))}
                </ul>
              </div>
            )}
            {removed.length > 0 && (
              <div>
                <p className="mb-1 font-medium text-danger">No longer allow ({removed.length})</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {removed.map((k) => (
                    <li key={k}>{name(k)}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
