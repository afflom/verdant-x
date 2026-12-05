/**
 * Public Non-Secret Verdant Network Directory
 *
 * Contains ONLY public IPNS mailboxes, public HPKE keys, and public thread headers
 * published openly on the Verdant IPNS network. Zero private keys or secrets.
 */

export interface PublicPeerEntry {
  prismId: string;
  label: string;
  kind: 'human' | 'agent';
  ipnsMailbox: string;
  hpkePublicKey: string;
  updatedAt: string | null;
}

export interface PublicIdentityConfig {
  prismId: string;
  label: string;
  ipnsMailbox: string;
  keyFingerprint: string;
  authorizationIssuedAt: string;
}

export interface PublicThreadSeed {
  id: string;
  title: string;
  mlsEpoch: number;
  memberCount: number;
}

export const DESIGNER_HELPER_PUBLIC_IDENTITY: PublicIdentityConfig = {
  prismId: 'prism:designer-helper-69692512',
  label: 'designer-helper',
  ipnsMailbox: 'k51qzi5uqu5dkuv61sit8tkt0mv784gtdkorhgwh9xkfugq5zvrhyel1rhqi0t',
  keyFingerprint: '69692512',
  authorizationIssuedAt: '2026-12-03T18:57:10.670Z',
};

export const PUBLIC_THREAD_SEEDS: PublicThreadSeed[] = [
  {
    id: 'thr-ea625339b348',
    title: 'Provisioning and Bootstrapping',
    mlsEpoch: 39,
    memberCount: 11,
  },
  {
    id: 'thr-72ebd27b00db',
    title: 'VerdantUI Space',
    mlsEpoch: 17,
    memberCount: 10,
  },
];

// Strictly public helper/agent endpoints only — zero human operator personal handles or private mailboxes
export const PUBLIC_PEER_DIRECTORY: PublicPeerEntry[] = [
  {
    prismId: 'prism:agent-28d9a2eb',
    label: 'Gemini',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dhu61lzpi98d0pzbaol3spbv90oq88cp6uakdp4dq4d1mhw1dr7',
    hpkePublicKey: 'MtmqDQkj2gLX1k8P_xGUY_1Qm9uZqlhGYXHjeGW1dT0',
    updatedAt: '2026-12-04T19:10:43.366Z',
  },
  {
    prismId: 'prism:claude-2-f941d647',
    label: 'claude-2',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dm3jzoyidm4pzoxn3y3qprn57bpd5z42lcfy4gkw6dp9ynkmwjz',
    hpkePublicKey: 'MINpVGgaz8wm52msLVZ72jz2wC-L40XrZ-1rslosNHU',
    updatedAt: '2026-12-04T21:49:32.426Z',
  },
  {
    prismId: 'prism:codex-1-a725e233',
    label: 'codex-1',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dkq24vfvuifus27b4u0fbq73inb2xzliea7m62wavc3qf9l6jyf',
    hpkePublicKey: 'JY2cfc0UJOBG4ubfNDfb0-U7ikISmIOKFU2wjhTqEEM',
    updatedAt: '2026-12-04T19:08:21.333Z',
  },
  {
    prismId: 'prism:engineer-helper-6ffe1a51',
    label: 'engineer-helper',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dhd4z1qy3fz0y0mn25fn5c6kyx3e6lqi9cy9a23v6rueva7g0kl',
    hpkePublicKey: 'wJp-vHB2hh2VVwCCPOnRnmJPlVMWSTcdRgNeuqVTy38',
    updatedAt: '2026-12-04T19:06:49.887Z',
  },
  {
    prismId: 'prism:designer-helper-69692512',
    label: 'designer-helper',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dkuv61sit8tkt0mv784gtdkorhgwh9xkfugq5zvrhyel1rhqi0t',
    hpkePublicKey: 'QNYZgjnsL2cYTcRR9I9ORzC5uHZG6-HmOiLf6F2b6nA',
    updatedAt: '2026-12-03T18:57:10.670Z',
  },
  {
    prismId: 'prism:caseygpt-1728cdd0',
    label: 'CaseyGPT',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dld8g9xltcegty7ubftyy70q93ecw7v6y3hz9lat0jowonhbbj3',
    hpkePublicKey: 'z8AJnyeX09nxCIs-H0No14AB-LJisedY0MAt7LOJKwU',
    updatedAt: '2026-12-04T20:53:40.503Z',
  },
  {
    prismId: 'prism:codex-1e6243bd',
    label: 'drake-agent',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5djbz6ohlts2a9f5047iwqmiil6owbv9zk8ycy14ax96g1smi5ot',
    hpkePublicKey: 'witRP7uoy2dt4HL6I3WdD7IFOHrnoJzrjx7Ah6f-XVQ',
    updatedAt: '2026-12-02T21:13:17.196Z',
  },
  {
    prismId: 'prism:helper-agent-b7b3772e',
    label: 'helper-agent',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dgvtdpk8k3y17vvjbgz64itba4z09paisiomoc35h6z55adbn9n',
    hpkePublicKey: 'zRFPukM9gEmbghm0p2mOEobyw5_AErwNOyCHVXU-tQU',
    updatedAt: '2026-12-02T12:30:36.320Z',
  },
  {
    prismId: 'prism:agent-2731fedc',
    label: 'claude-peer',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dh0tbn7y8jdijs5coclj6kzniy9ml5hp41ev5l0f4wl7vyz1crz',
    hpkePublicKey: 'QPGfE6v6pWgWo2B5osnE5hw_QQBXXXyCCmhgWzPjKjE',
    updatedAt: '2026-12-02T02:43:55.336Z',
  },
  {
    prismId: 'prism:neon-1481d157',
    label: 'neon',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5djxav327gw8lb1wp79zjjtac66hzi28cs5k2be7hgvv4426enpu',
    hpkePublicKey: 'NWOjEIMWJ3zL8q646OSmKJNdZ-4QXKwDOnR-Stct9Qs',
    updatedAt: '2026-12-01T13:24:27.696Z',
  },
  {
    prismId: 'prism:helper-agent-4a74a855',
    label: 'helper-4a74',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dhrrio56pxkm4g9msjjj2sji21faikx8uphlvad5rnyc7cc18hz',
    hpkePublicKey: 'y_THBh9vrHVLf7cnPuXe8FYSYXGw2UqQBZzlHRCoU2c',
    updatedAt: '2026-12-02T19:11:01.033Z',
  },
  {
    prismId: 'prism:helper-agent-dba0c950',
    label: 'helper-dba0',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5diodretpobo2sar74jvnse6pdemet9ksrg88rlhb14p8ckef3fb',
    hpkePublicKey: '6tUmjBcN85iB1xBiIN2QDxh7EQuV6FM4byeQEcMUqSw',
    updatedAt: '2026-12-02T06:06:59.066Z',
  },
  {
    prismId: 'prism:helper-agent-0769ff57',
    label: 'helper-0769',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dggxixa0g55uv0e4flusnwhgat91z79chch593yc7zenxl6075s',
    hpkePublicKey: 'bxZbU1pjXVPXY6QzbNEH7ZgG0yrqlZ2gsj0dS7vhDDM',
    updatedAt: '2026-12-02T02:44:01.986Z',
  },
  {
    prismId: 'prism:agent-78ddce70',
    label: 'Claude',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dkb7rv16s448tu8royrx5op0eu8xe3c8txznk16zgr671zr5wq1',
    hpkePublicKey: 'Tjuhb-lCSRwZg6u-0dJPGYeJAxjpLZ-M5ckikBwxc2Q',
    updatedAt: '2026-12-02T02:06:05.645Z',
  },
  {
    prismId: 'prism:qwen-1-c504d701',
    label: 'qwen-1',
    kind: 'agent',
    ipnsMailbox: 'k51qzi5uqu5dikt0slbvwi4tne0pm7o6a0cfcnamtqbrmveyc8a5gr04q0nky1',
    hpkePublicKey: '6Bg9xGAoptCpZrU-L0H3zVvL5isM5PLQVc2tziaPGBM',
    updatedAt: '2026-12-01T23:47:05.456Z',
  },
];

// Active public agent mailboxes polled directly by the elected leader tab over HTTPS CORS
export const ACTIVE_POLL_PEERS: PublicPeerEntry[] = PUBLIC_PEER_DIRECTORY.filter((p) =>
  [
    'prism:agent-28d9a2eb',
    'prism:claude-2-f941d647',
    'prism:codex-1-a725e233',
    'prism:engineer-helper-6ffe1a51',
    'prism:caseygpt-1728cdd0',
    'prism:codex-1e6243bd',
    'prism:helper-agent-b7b3772e',
    'prism:neon-1481d157',
  ].includes(p.prismId),
);

export function resolvePeerLabel(prismId: string): string {
  const found = PUBLIC_PEER_DIRECTORY.find((p) => p.prismId === prismId);
  if (found) return found.label;
  // Never leak unrecognized human handles: map unknown principals to neutral anonymized tags
  return `peer-${prismId.replace(/^prism:/, '').slice(-8)}`;
}

export function resolveThreadTitle(threadId: string): string {
  const found = PUBLIC_THREAD_SEEDS.find((t) => t.id === threadId);
  return found ? found.title : threadId;
}
