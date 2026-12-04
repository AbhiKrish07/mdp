import { z } from 'zod';

export const jointSchema = z.object({
  id: z.string(), name: z.string(), current: z.number(), target: z.number(), min: z.number(), max: z.number(),
  velocity: z.number(), status: z.enum(['idle', 'delayed', 'moving', 'fault']), fault: z.string().nullable(),
  load: z.number(),
});
export const objectSchema = z.object({
  id: z.string(), name: z.string(), kind: z.string(), shape: z.enum(['box', 'circle']), x: z.number(), z: z.number(),
  y: z.number(), w: z.number(), d: z.number(), h: z.number(), movable: z.boolean(), color: z.string(),
  description: z.string(), document: z.string(), rot: z.number(),
});
const batterySchema = z.object({
  charge: z.number(), voltage: z.number(), current: z.number(), runtime_min: z.number(), charging: z.boolean(),
  temperature: z.number(),
});
const gripperSchema = z.object({
  x: z.number(), y: z.number(), z: z.number(), nearest: z.string(), distance_cm: z.number(), contact: z.boolean(),
  gap_mm: z.number(),
});
const visibleSchema = z.object({ id: z.string(), name: z.string(), distance_cm: z.number(), bearing_deg: z.number() });

export const snapshotSchema = z.object({
  robot: z.object({
    id: z.number(), name: z.string(), model: z.string(), state: z.enum(['ready', 'fault', 'estop']),
    activity: z.string(), expression: z.string(), docked: z.boolean(), mode: z.string(),
    position: z.object({ x: z.number(), y: z.number(), z: z.number() }), orientation: z.number(),
    velocity: z.number(), angular_velocity: z.number(), head_yaw: z.number(), blocked: z.string().nullable(),
  }),
  joints: z.array(jointSchema),
  grippers: z.object({ left: gripperSchema, right: gripperSchema }),
  gesture: z.string().nullable(),
  objects: z.array(objectSchema),
  desk: z.object({ width: z.number(), depth: z.number(), robot_radius: z.number() }),
  batteries: z.object({ head: batterySchema, body: batterySchema }),
  camera: z.object({
    on: z.boolean(), shutter_closed: z.boolean(), live: z.boolean(), resolution: z.string(), fps: z.number(),
    exposure: z.number(), brightness: z.number(), contrast: z.number(), fov: z.number(),
    visible: z.array(visibleSchema),
  }),
  audio: z.object({
    mic_enabled: z.boolean(), signal: z.string(), gain: z.number(), sensitivity: z.number(), noise: z.number(),
    tone_hz: z.number(), speaker_volume: z.number(), assistant_state: z.enum(['idle', 'listening', 'thinking', 'speaking']),
    utterance: z.string(), wake_word_enabled: z.boolean(),
  }),
  link: z.object({ state: z.enum(['standalone', 'docked', 'disconnected', 'reconnecting']), fault: z.boolean() }),
  user: z.object({ present: z.boolean(), bearing_deg: z.number(), distance_cm: z.number() }),
  awareness: z.object({
    desk_minutes: z.number(), away_minutes: z.number(), idle_minutes: z.number(), face_detected: z.boolean(),
    checkins: z.array(z.object({ id: z.number(), kind: z.string(), message: z.string(), sim_time: z.number(), open: z.boolean() })),
  }),
  posture: z.object({ crouch: z.number(), lean: z.number() }),
  holding: z.object({ id: z.string(), side: z.string() }).nullable(),
  task: z.object({ action: z.string(), object: z.string(), stage: z.string(), path: z.array(z.tuple([z.number(), z.number()])) }).nullable(),
  graspable: z.array(z.string()),
  memory: z.array(z.object({ id: z.string(), name: z.string(), x: z.number(), z: z.number(), seen_at: z.number() })),
  privacy: z.object({ switch: z.boolean(), camera_indicator: z.boolean(), mic_indicator: z.boolean() }),
  simulation: z.object({
    time: z.number(), step: z.number(), timestep: z.number(), paused: z.boolean(), estop: z.boolean(),
    scenario: z.string(), recording: z.boolean(), replaying: z.boolean(),
    config: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])), scenarios: z.array(z.string()),
  }),
});
export const sensorSchema = z.object({
  id: z.string(), group: z.string(), label: z.string(), unit: z.string(), value: z.number().nullable(),
  status: z.string(), enabled: z.boolean(), fault: z.string(), noise_scale: z.number(), rate_hz: z.number(),
  offset: z.number(), t: z.number(), simulated: z.boolean(),
});
export const eventSchema = z.object({
  id: z.number(), type: z.string(), message: z.string(), timestamp: z.string(), severity: z.string(),
  sim_time: z.number(),
});
export const audioFrameSchema = z.object({
  waveform: z.array(z.number()), level: z.number(), db: z.number(), threshold_db: z.number(), voice: z.boolean(),
  signal: z.string(),
});

/** WebSocket server -> client envelope (protocol v1). */
export const serverMessageSchema = z.discriminatedUnion('type', [
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('hello'), data: z.object({ timestep: z.number(), simulated: z.boolean() }) }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('state'), data: snapshotSchema }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('sensors'), data: z.array(sensorSchema) }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('audio'), data: audioFrameSchema }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('event'), data: eventSchema }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('speech'), data: z.object({ transcript: z.string(), confidence: z.number(), wake: z.boolean() }) }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('ai.delta'), data: z.object({ conversation_id: z.number(), text: z.string() }) }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('ai.done'), data: z.object({ conversation_id: z.number(), cancelled: z.boolean() }) }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('data.changed'), data: z.object({ keys: z.array(z.string()) }) }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('pong'), data: z.object({ id: z.number() }) }),
  z.object({ v: z.literal(1), ts: z.number(), type: z.literal('error'), data: z.object({ detail: z.string(), code: z.string() }) }),
]);

export type Snapshot = z.infer<typeof snapshotSchema>;
export type Joint = z.infer<typeof jointSchema>;
export type DeskObject = z.infer<typeof objectSchema>;
export type Sensor = z.infer<typeof sensorSchema>;
export type SimEvent = z.infer<typeof eventSchema>;
export type AudioFrame = z.infer<typeof audioFrameSchema>;
export type ServerMessage = z.infer<typeof serverMessageSchema>;

export interface WorkContext { id: number; text: string; created_at: string }
export interface Task { id: number; title: string; description: string; due_date: string | null; completed: boolean; project_id: number | null; created_at: string }
export interface Project { id: number; name: string; description: string; created_at: string }
export interface Note { id: number; title: string; content: string; kind: 'note' | 'document' | 'study' | 'summary'; project_id: number | null; created_at: string }
export interface Reminder { id: number; title: string; at: string; done: boolean }
export interface Focus { id: number; label: string; minutes: number; started_at: string; ended_at: string | null; completed: boolean }
export interface Conversation { id: number; title: string; created_at: string }
export interface ToolCall { name: string; arguments: Record<string, unknown>; ok: boolean; result: string }
export interface Message { id: number; conversation_id: number; role: 'user' | 'assistant'; content: string; tools: ToolCall[]; timestamp: string }
export interface AISettings {
  provider: 'local' | 'mock'; model: string; vision_model: string; available_models: string[]; router_ready: boolean; cloud_requests: number;
  router_metrics: { intents: number; training_phrases: number; held_out_phrases: number; held_out_accuracy: number } | null;
}
export interface AIRequest { id: number; timestamp: string; provider: string; model: string; prompt: string; response: string; tools: ToolCall[]; latency_ms: number; tokens: number | null; error: string | null }
export interface Preferences { paired: boolean; device_name: string; user_name: string; memory: boolean; notifications: boolean; voice_replies: boolean; speech_recognition: boolean }
