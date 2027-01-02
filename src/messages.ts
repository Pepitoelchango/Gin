import type { GinErrorCode } from './errors.js';

export type OutputFormat = 'jpeg' | 'png' | 'webp';

export type RotationAngle = 90 | 180 | 270;

export interface ResizeRequest {
  width?: number;
  height?: number;
  fit: 'inside' | 'cover' | 'contain' | 'fill' | 'outside';
  position: number;
  background: [number, number, number, number];
  withoutEnlargement: boolean;
  kernel?: 'lanczos3' | 'lanczos2' | 'mks2013' | 'mks2021';
}

export interface PipelineRequest {
  autorotate: boolean;
  rotate?: RotationAngle;
  rotateBeforeResize?: boolean;
  resize?: ResizeRequest;
  format: OutputFormat;
  quality?: number;
  jpegOptimizeCoding?: boolean;
  pngCompression?: number;
  pngFilter?: number;
  webpEffort?: number;
}

export interface WorkerRequest {
  id: number;
  kind: 'metadata' | 'process' | 'warm' | 'validate';
  bytes: Uint8Array;
  wasmModule: WebAssembly.Module | null;
  limitInputPixels: number | null;
  limitOutputPixels: number | null;
  animated?: boolean;
  pipeline?: PipelineRequest;
}

export interface MetadataResult {
  format: OutputFormat;
  width: number;
  height: number;
  pages: number;
  isAnimated: boolean;
}

interface WorkerMemoryReport {
  heapBytes?: number;
  vipsMemHighwater?: number;
}

export interface WorkerMetadataSuccess extends WorkerMemoryReport {
  id: number;
  ok: true;
  kind: 'metadata';
  metadata: MetadataResult;
}

export interface WorkerProcessSuccess extends WorkerMemoryReport {
  id: number;
  ok: true;
  kind: 'process';
  data: Uint8Array;
  width: number;
  height: number;
  format: OutputFormat;
}

export interface WorkerWarmSuccess extends WorkerMemoryReport {
  id: number;
  ok: true;
  kind: 'warm';
}

export interface WorkerValidateSuccess extends WorkerMemoryReport {
  id: number;
  ok: true;
  kind: 'validate';
  metadata: MetadataResult;
}

export type WorkerSuccess = WorkerMetadataSuccess | WorkerProcessSuccess | WorkerWarmSuccess | WorkerValidateSuccess;

export interface WorkerFailure extends WorkerMemoryReport {
  id: number;
  ok: false;
  code: GinErrorCode;
  message: string;
}

export type WorkerResponse = WorkerSuccess | WorkerFailure;

export type ProgressStage = 'queued' | 'decoding' | 'processing' | 'encoding';

export interface WorkerProgress {
  id: number;
  kind: 'progress';
  stage: ProgressStage;
}

export type WorkerMessage = WorkerResponse | WorkerProgress;
