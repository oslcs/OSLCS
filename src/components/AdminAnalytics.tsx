import { useMemo } from 'react';
import type { DownloadRecord, EmployeeRecord } from '../types/oslcs';

interface AdminAnalyticsProps {
  employees: EmployeeRecord[];
  downloads: DownloadRecord[];
}

export function AdminAnalytics({ employees, downloads }: AdminAnalyticsProps) {
  // 1. Daily registrations (last 14 days)
  const dailyData = useMemo(() => {
    const days: Array<{ key: string; label: string; count: number }> = [];
    const now = new Date();
    const map = new Map<string, number>();

    for (let i = 13; i >= 0; i -= 1) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      days.push({ key, label, count: 0 });
      map.set(key, 0);
    }

    for (const emp of employees) {
      const key = emp.submittedAt.toISOString().slice(0, 10);
      if (map.has(key)) {
        map.set(key, (map.get(key) || 0) + 1);
      }
    }

    return days.map((d) => ({ ...d, count: map.get(d.key) || 0 }));
  }, [employees]);

  // 2. Monthly registrations (last 6 months)
  const monthlyData = useMemo(() => {
    const months: Array<{ key: string; label: string; count: number }> = [];
    const now = new Date();
    const map = new Map<string, number>();

    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
      months.push({ key, label, count: 0 });
      map.set(key, 0);
    }

    for (const emp of employees) {
      const key = `${emp.submittedAt.getFullYear()}-${String(emp.submittedAt.getMonth() + 1).padStart(2, '0')}`;
      if (map.has(key)) {
        map.set(key, (map.get(key) || 0) + 1);
      }
    }

    return months.map((m) => ({ ...m, count: map.get(m.key) || 0 }));
  }, [employees]);

  // 3. Downloads breakdown by format
  const downloadFormatData = useMemo(() => {
    const counts = { PNG: 0, PDF: 0, PRINT: 0, ZIP: 0 };
    for (const dl of downloads) {
      if (dl.format in counts) {
        counts[dl.format] += 1;
      }
    }
    return [
      { label: 'PNG Cards', count: counts.PNG, color: '#5B047B' },
      { label: 'PDF Cards', count: counts.PDF, color: '#C8102E' },
      { label: 'Print Jobs', count: counts.PRINT, color: '#0F172A' },
      { label: 'Batch ZIP', count: counts.ZIP, color: '#15803D' },
    ];
  }, [downloads]);

  // 4. Designation-wise employee count
  const designationData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const emp of employees) {
      const key = emp.designation.trim() || 'UNSPECIFIED';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([designation, count]) => ({ designation, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [employees]);

  const maxDaily = Math.max(1, ...dailyData.map((d) => d.count));
  const maxMonthly = Math.max(1, ...monthlyData.map((m) => m.count));
  const maxDownloadFmt = Math.max(1, ...downloadFormatData.map((d) => d.count));
  const maxDesignation = Math.max(1, ...designationData.map((d) => d.count));

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Daily Registrations Chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-baseline justify-between gap-4 mb-6">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Daily Registrations</h3>
            <p className="text-xs text-slate-500 mt-0.5">Applications submitted over the last 14 days</p>
          </div>
          <span className="text-sm font-semibold text-slate-900 font-mono-tabular">
            {dailyData.reduce((acc, item) => acc + item.count, 0)} total
          </span>
        </div>

        <div className="h-52 flex items-end gap-2 pt-4 border-b border-slate-200 pb-2">
          {dailyData.map((item) => {
            const pct = Math.round((item.count / maxDaily) * 100);
            return (
              <div key={item.key} className="flex-1 flex flex-col items-center gap-1.5 group h-full justify-end">
                <span className="text-[11px] font-mono-tabular text-slate-600 opacity-0 group-hover:opacity-100 transition-opacity">
                  {item.count}
                </span>
                <div className="w-full flex items-end justify-center h-36 bg-slate-50 rounded-t-sm overflow-hidden">
                  <div
                    className="w-full bg-[#C8102E] hover:bg-[#A50D25] transition-all rounded-t-sm"
                    style={{ height: `${item.count > 0 ? Math.max(10, pct) : 2}%`, opacity: item.count > 0 ? 1 : 0.25 }}
                    title={`${item.label}: ${item.count} applications`}
                  />
                </div>
                <span className="text-[10px] text-slate-500 font-mono-tabular whitespace-nowrap -rotate-45 origin-top-left translate-y-2">
                  {item.label}
                </span>
              </div>
            );
          })}
        </div>
        <div className="h-6" />
      </div>

      {/* Monthly Registrations Chart */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-baseline justify-between gap-4 mb-6">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Monthly Registrations</h3>
            <p className="text-xs text-slate-500 mt-0.5">6-month employee onboarding volume</p>
          </div>
          <span className="text-sm font-semibold text-slate-900 font-mono-tabular">
            {monthlyData.reduce((acc, item) => acc + item.count, 0)} total
          </span>
        </div>

        <div className="h-52 flex items-end gap-4 pt-4 border-b border-slate-200 pb-2">
          {monthlyData.map((item) => {
            const pct = Math.round((item.count / maxMonthly) * 100);
            return (
              <div key={item.key} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                <span className="text-xs font-semibold font-mono-tabular text-slate-700">
                  {item.count}
                </span>
                <div className="w-full max-w-[44px] flex items-end justify-center h-36 bg-slate-50 rounded-t-md overflow-hidden">
                  <div
                    className="w-full bg-[#5B047B] hover:bg-[#490363] transition-all rounded-t-md"
                    style={{ height: `${item.count > 0 ? Math.max(10, pct) : 3}%`, opacity: item.count > 0 ? 1 : 0.25 }}
                    title={`${item.label}: ${item.count} registrations`}
                  />
                </div>
                <span className="text-xs text-slate-600 font-mono-tabular whitespace-nowrap">
                  {item.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Total Card Downloads */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-baseline justify-between gap-4 mb-6">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Total Card Downloads</h3>
            <p className="text-xs text-slate-500 mt-0.5">Distribution across PNG, PDF, Print, and ZIP exports</p>
          </div>
          <span className="text-sm font-semibold text-slate-900 font-mono-tabular">
            {downloads.length} exports
          </span>
        </div>

        <div className="space-y-4">
          {downloadFormatData.map((item) => {
            const pct = Math.round((item.count / maxDownloadFmt) * 100);
            return (
              <div key={item.label} className="space-y-1.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium text-slate-700">{item.label}</span>
                  <span className="font-semibold text-slate-900 font-mono-tabular">{item.count}</span>
                </div>
                <div className="w-full h-2.5 bg-slate-100 rounded-sm overflow-hidden">
                  <div
                    className="h-full rounded-sm transition-all"
                    style={{ width: `${item.count > 0 ? Math.max(4, pct) : 0}%`, backgroundColor: item.color }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Designation-wise Employee Count */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-baseline justify-between gap-4 mb-6">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Designation-wise Employee Count</h3>
            <p className="text-xs text-slate-500 mt-0.5">Headcount breakdown across registered roles</p>
          </div>
          <span className="text-sm font-semibold text-slate-900 font-mono-tabular">
            {designationData.length} roles
          </span>
        </div>

        {designationData.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            No employee registrations recorded yet.
          </div>
        ) : (
          <div className="space-y-3.5">
            {designationData.map((item) => {
              const pct = Math.round((item.count / maxDesignation) * 100);
              return (
                <div key={item.designation} className="space-y-1">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="font-medium text-slate-800 truncate">{item.designation}</span>
                    <span className="font-semibold text-slate-900 font-mono-tabular shrink-0">
                      {item.count}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-100 rounded-sm overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-[#C8102E] to-[#5B047B] rounded-sm transition-all"
                      style={{ width: `${Math.max(6, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
