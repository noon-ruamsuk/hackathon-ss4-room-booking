// /staff/queues: call queue (today) and approval queue (all days). 2 tabs below 840px, 2 columns from 840px.
import { useCallback, useState } from 'react';
import type { WorkQueuesResponse } from '../../contracts/api-types.ts';
import { Button, PageTitle, StaleDataBanner, TabPanel, Tabs } from '../../ui/index.ts';
import { staffApi } from '../../web/api-client/index.ts';
import { capCount, timeOfIso } from '../../web/format.ts';
import { POLL_MS, useResource } from '../../web/state/resource.ts';
import { ApprovalQueueList, CallQueueList, QueueSection } from './board/QueuePanel.tsx';
import { useMedia } from './board/useMedia.ts';
import './board/board.css';

export default function QueuesPage() {
  const queues = useResource<WorkQueuesResponse>('staff-queues', staffApi.queues, { pollMs: POLL_MS, refetchOnFocus: true });
  const twoCols = useMedia('(min-width: 840px)');
  const [tab, setTab] = useState<'call' | 'approval'>('call');
  const onChanged = useCallback(() => {
    void queues.reload();
  }, [queues]);
  const d = queues.data;

  const call = (
    <QueueSection title="โทรตามวันนี้" id="queue-call" count={d ? d.callQueue.length : null} queues={queues}>
      {(x) => <CallQueueList items={x.callQueue} serverNow={x.serverNow} onChanged={onChanged} />}
    </QueueSection>
  );
  const approval = (
    <QueueSection title="รอร้านอนุมัติ" id="queue-approval" count={d ? d.approvalQueue.length : null} queues={queues}>
      {(x) => <ApprovalQueueList items={x.approvalQueue} serverNow={x.serverNow} onChanged={onChanged} />}
    </QueueSection>
  );

  return (
    <div className="ui-stack ui-stack--lg">
      <PageTitle>งานรอติดตาม</PageTitle>
      <div className="sb-meta">
        <span className="u-small u-muted" data-testid="queues-updated">{queues.updatedAt ? `อัปเดตล่าสุด ${timeOfIso(queues.updatedAt)} น.` : 'กำลังโหลด…'}</span>
        <Button variant="tertiary" icon="refresh" loading={queues.refreshing} loadingLabel="กำลังรีเฟรช…" onClick={() => void queues.reload()} data-testid="queues-refresh">รีเฟรช</Button>
      </div>
      {queues.stale && queues.updatedAt ? <StaleDataBanner updatedAt={timeOfIso(queues.updatedAt)} onRetry={() => void queues.reload()} /> : null}
      {twoCols ? (
        <div className="sb-queue-cols">{call}{approval}</div>
      ) : (
        <div className="ui-stack">
          <Tabs
            label="งานรอติดตาม"
            idPrefix="queues"
            value={tab}
            onChange={setTab}
            items={[
              { value: 'call', label: `โทรตาม (${d ? capCount(d.callQueue.length) : '–'})`, testId: 'queues-tab-call' },
              { value: 'approval', label: `รออนุมัติ (${d ? capCount(d.approvalQueue.length) : '–'})`, testId: 'queues-tab-approval' },
            ]}
          />
          <TabPanel idPrefix="queues" value="call" hidden={tab !== 'call'}>{call}</TabPanel>
          <TabPanel idPrefix="queues" value="approval" hidden={tab !== 'approval'}>{approval}</TabPanel>
        </div>
      )}
    </div>
  );
}
