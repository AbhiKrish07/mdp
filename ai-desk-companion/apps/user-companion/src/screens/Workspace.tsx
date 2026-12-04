import { Sparkles, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Conversation, Note, Project } from '@desk/shared-types';
import { api, useResource } from '@desk/simulation-client';
import { act, Button, Card, cx, Empty, Modal, Query, Select, Tabs } from '@desk/ui';
import { TaskList, TodayContext } from '../parts';

type Tab = 'projects' | 'notes' | 'tasks' | 'conversations';
const KINDS: [Note['kind'], string][] = [['note', 'Note'], ['document', 'Document'], ['study', 'Study material'], ['summary', 'Summary']];
const blank = { title: '', content: '', kind: 'note' as Note['kind'], project_id: null as number | null };

function Notes({ projects, projectId }: { projects: Project[]; projectId?: number }) {
  const q = useResource<Note[]>('notes');
  const [edit, setEdit] = useState<(typeof blank & { id?: number }) | null>(null);
  const [kind, setKind] = useState<'all' | Note['kind']>('all');
  const save = async () => {
    if (!edit) return;
    const { id, title, content, kind: k, project_id } = edit;
    const r = await act(api(id ? `/notes/${id}` : '/notes', id ? 'PUT' : 'POST', { title: title.trim(), content, kind: k, project_id }), 'Saved');
    if (r) setEdit(null);
  };
  const summarise = async (n: Note) => {
    const r = await act(api<{ summary: string }>('/ai/summarize', 'POST', { text: n.content }));
    if (r) await act(api('/notes', 'POST', { title: `Summary: ${n.title}`.slice(0, 200), content: r.summary, kind: 'summary', project_id: n.project_id }), 'Summary saved (offline extractive)');
  };
  return (
    <div>
      <div className="mb-3 flex flex-wrap justify-between gap-2">
        <Tabs tabs={[['all', 'All'], ...KINDS]} value={kind} onChange={setKind} />
        <Button variant="primary" onClick={() => setEdit({ ...blank, project_id: projectId ?? null })}>New note</Button>
      </div>
      <Query q={q}>{(all) => {
        const list = all.filter((n) => (kind === 'all' || n.kind === kind) && (!projectId || n.project_id === projectId));
        if (!list.length) return <Empty title="Nothing here yet" hint="Notes, documents, study material and summaries live here." />;
        return (
          <div className="grid gap-2 sm:grid-cols-2">{list.map((n) => (
            <article key={n.id} className="rounded-xl border border-line bg-surface p-3">
              <button className="block w-full border-0 bg-transparent p-0 text-left text-ink" onClick={() => setEdit(n)}><div className="font-semibold">{n.title}</div><div className="label">{n.kind}{n.project_id ? ` · ${projects.find((p) => p.id === n.project_id)?.name ?? ''}` : ''}</div><p className="mt-1 mb-2 line-clamp-3 whitespace-pre-wrap">{n.content || 'Empty'}</p></button>
              <div className="flex justify-end gap-1">
                <Button variant="ghost" disabled={n.content.length < 20 || n.kind === 'summary'} onClick={() => void summarise(n)}><Sparkles size={13} />Summarise</Button>
                <Button variant="ghost" aria-label={`Delete ${n.title}`} onClick={() => void act(api(`/notes/${n.id}`, 'DELETE'))}><Trash2 size={13} /></Button>
              </div>
            </article>
          ))}</div>
        );
      }}</Query>
      <Modal title={edit?.id ? 'Edit note' : 'New note'} open={!!edit} onClose={() => setEdit(null)}>
        {edit && (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <input aria-label="Title" className="field" placeholder="Title" maxLength={200} value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
            <textarea aria-label="Content" className="field h-44" placeholder="Write something" maxLength={20000} value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <Select label="Type" value={edit.kind} options={KINDS} onChange={(k) => setEdit({ ...edit, kind: k as Note['kind'] })} />
              <Select label="Project" value={String(edit.project_id ?? '')} options={[['', 'None'], ...projects.map((p) => [String(p.id), p.name] as [string, string])]} onChange={(v) => setEdit({ ...edit, project_id: v ? Number(v) : null })} />
            </div>
            <Button type="submit" variant="primary" disabled={!edit.title.trim()}>Save</Button>
          </form>
        )}
      </Modal>
    </div>
  );
}

function Projects({ list }: { list: Project[] }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const project = list.find((p) => p.id === open);
  if (project) return (
    <div className="space-y-4">
      <Button onClick={() => setOpen(null)}>All projects</Button>
      <div><h2 className="m-0">{project.name}</h2><p className="label">{project.description}</p></div>
      <Card title="Tasks"><TaskList add projectId={project.id} filter={(t) => t.project_id === project.id} /></Card>
      <Card title="Notes and materials"><Notes projects={list} projectId={project.id} /></Card>
    </div>
  );
  return (
    <div className="space-y-3">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void act(api('/projects', 'POST', { name: name.trim(), description })).then((r) => { if (r) { setName(''); setDescription(''); } }); }}>
        <input aria-label="Project name" className="field !w-52" placeholder="Project name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        <input aria-label="Project description" className="field !w-auto min-w-40 flex-1" placeholder="Description (optional)" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
        <Button type="submit" variant="primary" disabled={!name.trim()}>Create project</Button>
      </form>
      {!list.length && <Empty title="No projects yet" />}
      <div className="grid gap-2 sm:grid-cols-2">{list.map((p) => (
        <div key={p.id} className="flex rounded-xl border border-line bg-surface">
          <button className="min-w-0 flex-1 border-0 bg-transparent p-3 text-left text-ink" onClick={() => setOpen(p.id)}><div className="font-semibold">{p.name}</div><div className="label truncate">{p.description || 'No description'}</div></button>
          <Button variant="ghost" aria-label={`Delete ${p.name}`} onClick={() => confirm(`Delete project "${p.name}"? Its tasks and notes are kept.`) && void act(api(`/projects/${p.id}`, 'DELETE'))}><Trash2 size={13} /></Button>
        </div>
      ))}</div>
    </div>
  );
}

export default function Workspace() {
  const [tab, setTab] = useState<Tab>('projects');
  const projects = useResource<Project[]>('projects');
  const conversations = useResource<Conversation[]>('conversations');
  return (
    <div className={cx('space-y-4 pb-4')}>
      <TodayContext />
      <Tabs tabs={[['projects', 'Projects'], ['notes', 'Notes & documents'], ['tasks', 'Tasks'], ['conversations', 'Saved conversations']]} value={tab} onChange={setTab} />
      {tab === 'projects' && <Query q={projects}>{(p) => <Projects list={p} />}</Query>}
      {tab === 'notes' && <Notes projects={projects.data ?? []} />}
      {tab === 'tasks' && <Card><TaskList add /></Card>}
      {tab === 'conversations' && <Query q={conversations} empty={<Empty title="No saved conversations" />}>{(c) => <Card>{c.map((x) => <div key={x.id} className="flex items-center justify-between border-t border-line py-2 first:border-0"><div><div>{x.title}</div><div className="label">{new Date(x.created_at).toLocaleString()}</div></div><Button onClick={async () => { const m = await act(api<{ role: string; content: string }[]>(`/conversations/${x.id}/messages`)); if (m) await act(api('/notes', 'POST', { title: x.title.slice(0, 200), kind: 'document', content: m.map((r) => `${r.role}: ${r.content}`).join('\n\n').slice(0, 20000) }), 'Saved as document'); }}>Save as document</Button></div>)}</Card>}</Query>}
    </div>
  );
}
