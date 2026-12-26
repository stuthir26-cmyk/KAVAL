// Thin kubectl wrapper for live mode. Inside the cluster kubectl uses Kaval's own
// service account, so the cluster (not just this code) limits what Kaval can do.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export const NAMESPACE = () => process.env.KAVAL_NAMESPACE || "otel-demo";

export async function kubectl(args: string[], timeoutMs = 10000): Promise<string> {
  const { stdout } = await run("kubectl", args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

export async function kubectlJson<T>(args: string[], timeoutMs = 10000): Promise<T> {
  return JSON.parse(await kubectl([...args, "-o", "json"], timeoutMs)) as T;
}

export interface K8sContainer {
  name: string;
  image: string;
  env?: { name: string; value?: string; valueFrom?: unknown }[];
  resources?: { limits?: Record<string, string>; requests?: Record<string, string> };
}

export interface K8sDeployment {
  metadata: { name: string; namespace: string; annotations?: Record<string, string>; labels?: Record<string, string>; generation?: number };
  spec: { replicas?: number; template: { spec: { containers: K8sContainer[] } } };
  status?: { readyReplicas?: number; availableReplicas?: number; replicas?: number; unavailableReplicas?: number };
}

export interface K8sPod {
  metadata: { name: string; labels?: Record<string, string>; ownerReferences?: { kind: string; name: string }[] };
  status?: {
    phase?: string;
    containerStatuses?: {
      name: string;
      restartCount: number;
      ready: boolean;
      state?: { waiting?: { reason?: string }; terminated?: { reason?: string } };
      lastState?: { terminated?: { reason?: string; finishedAt?: string; exitCode?: number } };
    }[];
  };
}

export async function listDeployments(ns = NAMESPACE()): Promise<K8sDeployment[]> {
  return (await kubectlJson<{ items: K8sDeployment[] }>(["get", "deployments", "-n", ns])).items;
}

export async function listPods(ns = NAMESPACE()): Promise<K8sPod[]> {
  return (await kubectlJson<{ items: K8sPod[] }>(["get", "pods", "-n", ns])).items;
}

export function revisionOf(d: K8sDeployment): number | undefined {
  const r = Number(d.metadata.annotations?.["deployment.kubernetes.io/revision"]);
  return Number.isFinite(r) ? r : undefined;
}

/**
 * Service name of a pod or ReplicaSet: the Deployment name, matched exactly.
 * "valkey-cart-5d9c7b8f6-x2k4q" -> "valkey-cart", never "cart".
 */
export function serviceOfObject(name: string, services: string[]): string | null {
  if (services.includes(name)) return name;
  const rs = name.match(/^(.+)-[a-z0-9]{6,10}$/); // ReplicaSet
  if (rs && services.includes(rs[1])) return rs[1];
  const pod = name.match(/^(.+)-[a-z0-9]{6,10}-[a-z0-9]{5}$/); // Deployment pod
  if (pod && services.includes(pod[1])) return pod[1];
  return null;
}

/** Service of a pod: owner chain first, then the name pattern. */
export function serviceOfPod(p: K8sPod, services: string[]): string | null {
  const label = p.metadata.labels?.["app.kubernetes.io/component"] ?? p.metadata.labels?.["app.kubernetes.io/name"];
  if (label && services.includes(label)) return label;
  return serviceOfObject(p.metadata.name, services);
}
