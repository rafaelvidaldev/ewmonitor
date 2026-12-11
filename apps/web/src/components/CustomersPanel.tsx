import React, { useMemo, useState } from "react";
import { apiFetch } from "../lib/api";

export interface CustomerItem {
  user_id: string;
  name: string | null;
  email: string;
  plants: Array<{ plant_id: string; plant_name: string }>;
}

export interface SimplePlant {
  id: string;
  name: string;
  city: string | null;
  work_mode: string | null;
  grid_status: string | null;
}

export function CustomersPanel({
  token,
  tenantId,
  customers,
  plants,
  onReload,
  onStatus,
}: {
  token: string;
  tenantId: string;
  customers: CustomerItem[];
  plants: SimplePlant[];
  onReload: () => Promise<void>;
  onStatus: (msg: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPlantIds, setNewPlantIds] = useState<string[]>([]);

  const [editing, setEditing] = useState<CustomerItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editPlantIds, setEditPlantIds] = useState<string[]>([]);

  const plantById = useMemo(
    () => new Map(plants.map((p) => [p.id, p])),
    [plants]
  );

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        (c.name ?? "").toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.plants.some((p) => p.plant_name.toLowerCase().includes(q))
    );
  }, [customers, search]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    onStatus("Criando acesso do cliente...");
    try {
      await apiFetch("/api/customers", {
        method: "POST",
        token,
        body: JSON.stringify({
          tenantId,
          name: newName,
          email: newEmail,
          password: newPassword,
          plantIds: newPlantIds,
        }),
      });
      setNewName("");
      setNewEmail("");
      setNewPassword("");
      setNewPlantIds([]);
      onStatus("Cliente cadastrado e vinculado com sucesso.");
      await onReload();
    } catch (err) {
      onStatus(err instanceof Error ? err.message : "Erro ao criar cliente.");
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    onStatus("Salvando alterações do cliente...");
    try {
      await apiFetch(`/api/customers/${editing.user_id}`, {
        method: "PATCH",
        token,
        body: JSON.stringify({
          tenantId,
          name: editName,
          plantIds: editPlantIds,
        }),
      });
      setEditing(null);
      onStatus("Cadastro e vínculos do cliente atualizados.");
      await onReload();
    } catch (err) {
      onStatus(err instanceof Error ? err.message : "Erro ao atualizar cliente.");
    }
  }

  function toggleId(list: string[], id: string, setter: (v: string[]) => void) {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  }

  return (
    <section className="space-y-6">
      {/* Inline Usage Guide */}
      <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-white">Clientes do Aplicativo</h2>
          <p className="text-xs text-slate-400 mt-0.5 max-w-3xl">
            Cada cliente enxerga exclusivamente as usinas vinculadas ao seu cadastro (isolamento por RLS no banco). Um mesmo cliente pode acompanhar várias usinas e uma usina pode ser compartilhada entre sócios ou familiares.
          </p>
        </div>
        <input
          placeholder="Buscar por cliente, e-mail ou usina..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="rounded-xl bg-[#070B14] border border-white/10 px-3.5 py-2 text-sm text-white w-full sm:w-72"
        />
      </div>

      <div className="grid xl:grid-cols-3 gap-6">
        {/* Left: Create or Edit Form */}
        <div className="rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6 space-y-4">
          {editing ? (
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-white">
                  Editar Cliente
                </h3>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Cancelar
                </button>
              </div>
              <p className="text-xs text-slate-400">{editing.email}</p>

              <label className="block text-xs">
                <span className="text-slate-300 font-medium">Nome</span>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>

              <div className="space-y-2">
                <span className="text-xs text-slate-300 font-medium block">
                  Usinas vinculadas ({editPlantIds.length} selecionadas)
                </span>
                <div className="max-h-56 overflow-y-auto space-y-1.5 rounded-xl bg-[#070B14] border border-white/[0.08] p-2.5">
                  {plants.map((p) => (
                    <label
                      key={p.id}
                      className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer py-1 px-1.5 rounded hover:bg-white/[0.04]"
                    >
                      <input
                        type="checkbox"
                        checked={editPlantIds.includes(p.id)}
                        onChange={() =>
                          toggleId(editPlantIds, p.id, setEditPlantIds)
                        }
                        className="accent-emerald-400"
                      />
                      <span className="truncate">{p.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition"
              >
                Salvar alterações
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreate} className="space-y-4">
              <div>
                <h3 className="text-base font-semibold text-white">
                  Cadastrar Novo Cliente
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Cria o login no Neon Auth e já libera o acesso às usinas marcadas abaixo.
                </p>
              </div>

              <label className="block text-xs">
                <span className="text-slate-300 font-medium">Nome completo</span>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ex: João da Silva"
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>

              <label className="block text-xs">
                <span className="text-slate-300 font-medium">E-mail de acesso</span>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="cliente@email.com"
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>

              <label className="block text-xs">
                <span className="text-slate-300 font-medium">
                  Senha inicial (mínimo 8 caracteres)
                </span>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-xl bg-[#070B14] border border-white/10 px-3 py-2 text-sm text-white"
                />
              </label>

              <div className="space-y-2">
                <span className="text-xs text-slate-300 font-medium block">
                  Vincular usinas ({newPlantIds.length} selecionadas)
                </span>
                <div className="max-h-44 overflow-y-auto space-y-1 rounded-xl bg-[#070B14] border border-white/[0.08] p-2.5">
                  {plants.map((p) => (
                    <label
                      key={p.id}
                      className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer py-1 px-1.5 rounded hover:bg-white/[0.04]"
                    >
                      <input
                        type="checkbox"
                        checked={newPlantIds.includes(p.id)}
                        onChange={() =>
                          toggleId(newPlantIds, p.id, setNewPlantIds)
                        }
                        className="accent-emerald-400"
                      />
                      <span className="truncate">{p.name}</span>
                    </label>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs transition"
              >
                Criar cliente e vincular
              </button>
            </form>
          )}
        </div>

        {/* Right: Customer List with Summarized Plant Status */}
        <div className="xl:col-span-2 rounded-2xl bg-[#0F172A]/85 backdrop-blur-md border border-white/[0.08] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-white">
              Clientes Cadastrados ({filteredCustomers.length})
            </h3>
          </div>

          {filteredCustomers.length === 0 ? (
            <div className="rounded-xl bg-[#070B14]/80 border border-dashed border-white/10 p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-200">
                Nenhum cliente cadastrado ainda
              </p>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Use o formulário ao lado para criar o primeiro acesso de cliente, vincular uma ou mais usinas e liberar o acompanhamento em tempo real.
              </p>
            </div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {filteredCustomers.map((c) => {
                let online = 0;
                let issues = 0;
                for (const lp of c.plants) {
                  const full = plantById.get(lp.plant_id);
                  if (full?.work_mode === "normal") online += 1;
                  else if (full) issues += 1;
                }

                return (
                  <div
                    key={c.user_id}
                    className="rounded-xl bg-[#070B14]/90 border border-white/[0.07] p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-semibold text-white">
                          {c.name ?? "Sem nome"}
                        </div>
                        <div className="text-xs text-slate-400">{c.email}</div>
                      </div>
                      <button
                        onClick={() => {
                          setEditing(c);
                          setEditName(c.name ?? "");
                          setEditPlantIds(c.plants.map((p) => p.plant_id));
                        }}
                        className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 transition"
                      >
                        Editar
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-2 text-[11px] tabular-nums">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                        {online} online
                      </span>
                      {issues > 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300">
                          {issues} atenção/offline
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-full bg-white/[0.06] text-slate-400">
                        {c.plants.length} usina(s)
                      </span>
                    </div>

                    <div className="text-xs text-slate-400 border-t border-white/[0.06] pt-2">
                      {c.plants.length > 0
                        ? c.plants.map((p) => p.plant_name).join(" • ")
                        : "Nenhuma usina vinculada"}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
