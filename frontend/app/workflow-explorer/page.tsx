'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import styles from './WorkflowExplorer.module.css';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  WORKFLOWS,
  type NodeCategory,
  type NodeStatus,
  type WorkflowId,
} from './workflowData';

function categoryClass(category: NodeCategory): string {
  switch (category) {
    case 'trigger':
      return styles.catTrigger;
    case 'frontend':
      return styles.catFrontend;
    case 'api':
      return styles.catApi;
    case 'condition':
      return styles.catCondition;
    case 'ai':
      return styles.catAi;
    case 'database':
      return styles.catDatabase;
    case 'context':
      return styles.catContext;
    case 'output':
      return styles.catOutput;
    case 'error':
      return styles.catError;
  }
}

function statusPillClass(status: NodeStatus): string {
  if (status === 'implemented') return `${styles.statusPill} ${styles.pillImplemented}`;
  if (status === 'partial' || status === 'pending') {
    return `${styles.statusPill} ${styles.pillPartial}`;
  }
  if (status === 'error') return `${styles.statusPill} ${styles.pillError}`;
  return `${styles.statusPill} ${styles.pillProposed}`;
}

export default function WorkflowExplorerPage() {
  const [workflowId, setWorkflowId] = useState<WorkflowId>('visitor-message');
  const [selectedNodeId, setSelectedNodeId] = useState<string>('vm-visitor');
  const [zoom, setZoom] = useState<number>(1);
  const [walkthroughIndex, setWalkthroughIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const workflow =
    WORKFLOWS.find((w) => w.id === workflowId) ?? WORKFLOWS[0];
  const activeWalkthroughNodeId =
    workflow.walkthroughOrder[walkthroughIndex] ?? workflow.nodes[0]?.id;
  const selectedNode =
    workflow.nodes.find((n) => n.id === selectedNodeId) ?? workflow.nodes[0];
  const visitedNodeIds = new Set(
    workflow.walkthroughOrder.slice(0, walkthroughIndex + 1),
  );
  const nextWalkthroughNodeId =
    workflow.walkthroughOrder[walkthroughIndex + 1] ?? null;
  const terminalNodeId =
    workflow.walkthroughOrder[workflow.walkthroughOrder.length - 1];
  const activeNodeObj = workflow.nodes.find(
    (n) => n.id === activeWalkthroughNodeId,
  );
  const nextNodeObj = nextWalkthroughNodeId
    ? workflow.nodes.find((n) => n.id === nextWalkthroughNodeId)
    : null;
  const terminalNodeObj = workflow.nodes.find((n) => n.id === terminalNodeId);

  useEffect(() => {
    const activeEl = document.querySelector(
      `[data-wf-node-id="${selectedNode.id}"]`,
    );
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'center',
      });
    }
  }, [selectedNode.id, workflowId]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setWalkthroughIndex((prev) => {
        if (prev >= workflow.walkthroughOrder.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        const next = prev + 1;
        const nextNodeId = workflow.walkthroughOrder[next];
        if (nextNodeId) setSelectedNodeId(nextNodeId);
        return next;
      });
    }, 1700);
    return () => window.clearInterval(timer);
  }, [isPlaying, workflow.walkthroughOrder]);

  function selectWorkflow(id: WorkflowId) {
    const nextWorkflow = WORKFLOWS.find((w) => w.id === id) ?? WORKFLOWS[0];
    setWorkflowId(id);
    setWalkthroughIndex(0);
    setIsPlaying(false);
    setSelectedNodeId(
      nextWorkflow.walkthroughOrder[0] ?? nextWorkflow.nodes[0]?.id ?? '',
    );
  }

  function stepWalkthrough(delta: number) {
    setIsPlaying(false);
    const next = Math.max(
      0,
      Math.min(workflow.walkthroughOrder.length - 1, walkthroughIndex + delta),
    );
    setWalkthroughIndex(next);
    const nextNodeId = workflow.walkthroughOrder[next];
    if (nextNodeId) setSelectedNodeId(nextNodeId);
  }

  function resetWalkthrough() {
    setIsPlaying(false);
    setWalkthroughIndex(0);
    const firstId = workflow.walkthroughOrder[0] ?? workflow.nodes[0]?.id;
    if (firstId) setSelectedNodeId(firstId);
  }

  const incomingEdges = workflow.edges.filter((e) => e.to === selectedNode.id);
  const outgoingEdges = workflow.edges.filter((e) => e.from === selectedNode.id);
  const nodeMap = new Map(workflow.nodes.map((n) => [n.id, n]));

  return (
    <div className={styles.shell}>
      <header className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <span className={styles.brandBadge}>Workflow Canvas</span>
          <h1 className={styles.pageTitle}>
            AI Sales Consultant — Workflow Explorer
          </h1>
        </div>

        <div className={styles.toolbarControls}>
          <button
            aria-label="Zoom out"
            className={styles.toolBtn}
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(2))))}
            type="button"
          >
            -
          </button>
          <span className={styles.zoomLabel}>{Math.round(zoom * 100)}%</span>
          <button
            aria-label="Zoom in"
            className={styles.toolBtn}
            onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
            type="button"
          >
            +
          </button>
          <button
            className={styles.toolBtn}
            onClick={() => setZoom(0.8)}
            type="button"
          >
            Fit
          </button>
          <button
            className={styles.toolBtn}
            onClick={() => setZoom(1)}
            type="button"
          >
            Reset View
          </button>
          <Link className={styles.toolBtn} href="/system-overview">
            System Overview
          </Link>
          <Link className={styles.toolBtn} href="/">
            Chat UI
          </Link>
        </div>
      </header>

      <div className={styles.workspace}>
        <aside aria-label="Workflow navigation" className={styles.sidebar}>
          <div>
            <h2 className={styles.sidebarHeading}>Workflows (6)</h2>
            <div className={styles.workflowList}>
              {WORKFLOWS.map((wf) => (
                <button
                  aria-pressed={wf.id === workflow.id}
                  className={`${styles.workflowBtn}${
                    wf.id === workflow.id ? ` ${styles.workflowBtnActive}` : ''
                  }`}
                  key={wf.id}
                  onClick={() => selectWorkflow(wf.id)}
                  type="button"
                >
                  <span className={styles.workflowBtnTitle}>{wf.name}</span>
                  <span className={styles.workflowBtnMeta}>
                    {wf.nodes.length} nodes · {wf.edges.length} connections
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <h2 className={styles.sidebarHeading}>Status Legend</h2>
            <div className={styles.legendList}>
              <div className={styles.legendItem}>
                <span className={`${styles.statusDot} ${styles.dotImplemented}`} />
                <span>Implemented & verified</span>
              </div>
              <div className={styles.legendItem}>
                <span className={`${styles.statusDot} ${styles.dotPartial}`} />
                <span>Partial / pending approval</span>
              </div>
              <div className={styles.legendItem}>
                <span className={`${styles.statusDot} ${styles.dotProposed}`} />
                <span>Proposed / not implemented</span>
              </div>
              <div className={styles.legendItem}>
                <span className={`${styles.statusDot} ${styles.dotError}`} />
                <span>Error or failure branch</span>
              </div>
            </div>
          </div>
        </aside>

        <main className={styles.canvasPane}>
          <div className={styles.canvasBanner}>
            <div>
              <strong>{workflow.name}</strong> — {workflow.description}
            </div>
            <div>
              Sample input: <code>{workflow.sampleInput}</code>
            </div>
          </div>

          <div className={styles.flowStory} aria-label="Live flow explanation">
            <div className={styles.flowStoryItem}>
              <strong>1. Currently Here</strong>
              <span>
                {selectedNode.title}: {selectedNode.overview}
              </span>
            </div>
            <div className={styles.flowStoryItem}>
              <strong>2. Where It Goes Next</strong>
              <span>
                {outgoingEdges.length === 0
                  ? 'End of this path.'
                  : outgoingEdges
                      .map(
                        (e) =>
                          `${e.label ? `[${e.label}] ` : ''}→ ${
                            nodeMap.get(e.to)?.title ?? e.to
                          }`,
                      )
                      .join(' · ')}
              </span>
            </div>
            <div className={styles.flowStoryItem}>
              <strong>3. Final Outcome</strong>
              <span>
                {selectedNode.category === 'error'
                  ? `${selectedNode.title}: ${selectedNode.output}`
                  : terminalNodeObj
                    ? `${terminalNodeObj.title}: ${terminalNodeObj.output}`
                    : selectedNode.output}
                {nextNodeObj && selectedNode.id === activeNodeObj?.id
                  ? ` (Next in Play: ${nextNodeObj.title})`
                  : ''}
              </span>
            </div>
          </div>

          <div className={styles.canvasScroller}>
            <div
              className={styles.canvasStage}
              style={{
                width: workflow.canvasWidth,
                height: workflow.canvasHeight,
                transform: `scale(${zoom})`,
              }}
            >
              <svg
                aria-hidden="true"
                className={styles.svgLayer}
                height={workflow.canvasHeight}
                width={workflow.canvasWidth}
              >
                <defs>
                  <marker
                    id="wf-arrow"
                    markerHeight="8"
                    markerWidth="8"
                    orient="auto"
                    refX="7"
                    refY="4"
                  >
                    <path d="M0,1 L7,4 L0,7 Z" fill="#6f7c9e" />
                  </marker>
                </defs>
                {workflow.edges.map((edge) => {
                  const fromNode = nodeMap.get(edge.from);
                  const toNode = nodeMap.get(edge.to);
                  if (!fromNode || !toNode) return null;

                  const x1 = fromNode.x + NODE_WIDTH;
                  const y1 = fromNode.y + NODE_HEIGHT / 2;
                  const x2 = toNode.x;
                  const y2 = toNode.y + NODE_HEIGHT / 2;
                  const dx = Math.max(48, Math.abs(x2 - x1) * 0.5);
                  const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;

                  const isHighlighted =
                    edge.from === activeWalkthroughNodeId ||
                    edge.from === selectedNode.id;
                  const isVisited =
                    visitedNodeIds.has(edge.from) && visitedNodeIds.has(edge.to);
                  const toneClass =
                    edge.tone === 'success'
                      ? styles.edgePathSuccess
                      : edge.tone === 'error'
                        ? styles.edgePathError
                        : edge.tone === 'branch'
                          ? styles.edgePathBranch
                          : '';

                  return (
                    <path
                      className={`${styles.edgePath} ${toneClass}${
                        isVisited ? ` ${styles.edgePathVisited}` : ''
                      }${
                        isHighlighted ? ` ${styles.edgePathActive}` : ''
                      }`}
                      d={d}
                      key={edge.id}
                      markerEnd="url(#wf-arrow)"
                    />
                  );
                })}
              </svg>

              {workflow.edges.map((edge) => {
                if (!edge.label) return null;
                const fromNode = nodeMap.get(edge.from);
                const toNode = nodeMap.get(edge.to);
                if (!fromNode || !toNode) return null;
                const midX = (fromNode.x + NODE_WIDTH + toNode.x) / 2;
                const midY = (fromNode.y + toNode.y + NODE_HEIGHT) / 2;
                return (
                  <button
                    className={styles.edgeLabel}
                    key={`lbl-${edge.id}`}
                    onClick={() => {
                      setIsPlaying(false);
                      setSelectedNodeId(edge.to);
                      const idx = workflow.walkthroughOrder.indexOf(edge.to);
                      if (idx >= 0) setWalkthroughIndex(idx);
                    }}
                    style={{ left: midX, top: midY }}
                    title={`Follow ${edge.label} to ${toNode.title}`}
                    type="button"
                  >
                    {edge.label}
                  </button>
                );
              })}

              {workflow.nodes.map((node) => {
                const isSelected = node.id === selectedNode.id;
                const isWalkthroughActive = node.id === activeWalkthroughNodeId;
                return (
                  <button
                    aria-pressed={isSelected}
                    className={`${styles.nodeCard} ${categoryClass(node.category)}${
                      isSelected ? ` ${styles.nodeCardSelected}` : ''
                    }${isWalkthroughActive ? ` ${styles.nodeCardActive}` : ''}`}
                    data-wf-node-id={node.id}
                    key={node.id}
                    onClick={() => {
                      setIsPlaying(false);
                      setSelectedNodeId(node.id);
                      const idx = workflow.walkthroughOrder.indexOf(node.id);
                      if (idx >= 0) setWalkthroughIndex(idx);
                    }}
                    style={{ left: node.x, top: node.y }}
                    type="button"
                  >
                    <span className={styles.handleLeft} aria-hidden="true" />
                    <span className={styles.handleRight} aria-hidden="true" />
                    <div className={styles.nodeTop}>
                      <span className={styles.nodeCatTag}>{node.category}</span>
                      <span className={statusPillClass(node.status)}>
                        {node.statusLabel}
                      </span>
                    </div>
                    <div className={styles.nodeTitle}>{node.title}</div>
                    <div className={styles.nodeSub}>{node.subtitle}</div>
                  </button>
                );
              })}
            </div>
          </div>
        </main>

        <aside aria-label="Node inspector" className={styles.inspector}>
          <span className={statusPillClass(selectedNode.status)}>
            {selectedNode.statusLabel}
          </span>
          <h2 className={styles.inspectorTitle}>{selectedNode.title}</h2>

          <div className={styles.inspectorGroup}>
            <h4>Overview</h4>
            <p>
              <strong>Category:</strong> {selectedNode.category}
            </p>
            <p>{selectedNode.overview}</p>
          </div>

          <div className={styles.inspectorGroup}>
            <h4>Input</h4>
            <p>{selectedNode.input}</p>
          </div>

          <div className={styles.inspectorGroup}>
            <h4>Processing</h4>
            <p>{selectedNode.processing}</p>
          </div>

          <div className={styles.inspectorGroup}>
            <h4>Output</h4>
            <p>{selectedNode.output}</p>
          </div>

          <div className={styles.inspectorGroup}>
            <h4>Connections</h4>
            <p>
              <strong>Incoming:</strong>{' '}
              {incomingEdges.length === 0
                ? 'None (entry node)'
                : incomingEdges
                    .map(
                      (e) =>
                        `${nodeMap.get(e.from)?.title ?? e.from}${
                          e.label ? ` [${e.label}]` : ''
                        }`,
                    )
                    .join(', ')}
            </p>
            <p>
              <strong>Outgoing:</strong>{' '}
              {outgoingEdges.length === 0
                ? 'None (terminal node)'
                : outgoingEdges
                    .map(
                      (e) =>
                        `${nodeMap.get(e.to)?.title ?? e.to}${
                          e.label ? ` [${e.label}]` : ''
                        }`,
                    )
                    .join(', ')}
            </p>
          </div>

          <div className={styles.inspectorGroup}>
            <h4>Source</h4>
            <p className={styles.inspectorCode}>
              {selectedNode.sourceFile} · {selectedNode.sourceSymbol}
              {selectedNode.sourceLines ? ` (L${selectedNode.sourceLines})` : ''}
            </p>
          </div>
        </aside>
      </div>

      <footer className={styles.walkthroughBar}>
        <div className={styles.walkthroughControls}>
          <button
            className={styles.toolBtn}
            onClick={() => setIsPlaying((p) => !p)}
            type="button"
          >
            {isPlaying ? 'Pause' : 'Play'}
          </button>
          <button
            className={styles.toolBtn}
            disabled={walkthroughIndex <= 0}
            onClick={() => stepWalkthrough(-1)}
            type="button"
          >
            Previous Step
          </button>
          <button
            className={styles.toolBtn}
            disabled={walkthroughIndex >= workflow.walkthroughOrder.length - 1}
            onClick={() => stepWalkthrough(1)}
            type="button"
          >
            Next Step
          </button>
          <button
            className={styles.toolBtn}
            onClick={resetWalkthrough}
            type="button"
          >
            Reset
          </button>
        </div>

        <div className={styles.walkthroughInfo}>
          <div>
            <span className={styles.simBadge}>Simulated walkthrough</span>
            <strong>
              Step {walkthroughIndex + 1} / {workflow.walkthroughOrder.length}:{' '}
              {nodeMap.get(activeWalkthroughNodeId)?.title}
            </strong>
          </div>
          <span>
            {nodeMap.get(activeWalkthroughNodeId)?.overview}
          </span>
        </div>
      </footer>
    </div>
  );
}
