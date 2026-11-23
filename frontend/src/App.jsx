import AccessGate from './components/AccessGate';
import { requestJson } from './utils/api';
import React, { useState, useEffect } from 'react';
import Header from './components/Header';
import StatsCards from './components/StatsCards';
import LeadTable from './components/LeadTable';
import LeadDrawer from './components/LeadDrawer';
import { getLeadGrade } from './data/leadsData';

const API_BASE = '';

export default function App() { return <AccessGate><RadarApp /></AccessGate>; }

function RadarApp() {
  const [leads, setLeads] = useState([]);
  const [isLoading, setIsLoading] = useState(true);


  const [leadTypeFilter, setLeadTypeFilter] = useState('order');
  const [selectedLead, setSelectedLead] = useState(null);
  const [selectedIndustry, setSelectedIndustry] = useState('Все сферы');
  const [selectedService, setSelectedService] = useState('Все услуги');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyWithPhone, setOnlyWithPhone] = useState(false);

  const [job, setJob] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [isScanningAll, setIsScanningAll] = useState(false);
  const [aiProgressMessage, setAiProgressMessage] = useState('');
  const [aiError, setAiError] = useState('');
  const [backendError, setBackendError] = useState('');
  const [jobError, setJobError] = useState('');

  const fetchBackendLeads = async () => {
    try {
      const data = await requestJson(`${API_BASE}/api/leads`);
      setBackendError('');
      {
        const formatted = data
          .map(item => ({
            id: item.id,
            company: item.company,
            industry: item.industry,
            service: item.service,
            contactName: item.contact_name,
            role: item.role,
            phone: item.phone,
            telegram: item.telegram,
            email: item.email,
            source: item.source,
            sourceType: item.source_type,
            leadType: item.lead_type || (String(item.id).startsWith('order-') ? 'order' : 'signal'),
            budget: item.budget,
            budgetStatus: item.budget_status,
            needsReview: item.review_required === true || item.qualification_status === 'needs_review' || item.budget_status === 'unpriced',
            reviewFlags: item.review_flags || (item.budget_status === 'unpriced' ? ['budget'] : []),
            country: item.country,
            score: item.score,
            grade: getLeadGrade(item.score ?? 0),
            verifiedDirect: item.verified_direct,
            requestText: item.request_text,
            suggestedSolution: item.suggested_solution,
            status: item.status,
            notes: item.notes,
            url: item.url,
            applyUrl: item.apply_url || item.url,
            title: item.title,
            date: item.created_at ? item.created_at.replace('T', ' ').slice(0, 16) : ""
          }));
        setLeads(formatted);
        setLastUpdated(Date.now());
      }
    } catch (e) {
      console.warn("Бэкенд пока не ответил:", e.message);
      setBackendError(`Не удалось загрузить лиды: ${e.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    try {
      localStorage.removeItem('studioradar_leads');
    } catch (e) {}

    fetchBackendLeads();

    let disposed = false, reconnectTimer, ws;
    const connect = () => {
      if (disposed) return;
      ws = new WebSocket(`${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws/leads`);
      ws.onmessage = event => {
        try { const msg = JSON.parse(event.data); if (['new_lead_detected', 'lead_status_updated'].includes(msg.type)) fetchBackendLeads(); } catch {}
      };
      ws.onclose = () => { if (!disposed) reconnectTimer = setTimeout(connect, 3000); };
    };
    connect();
    return () => { disposed = true; clearTimeout(reconnectTimer); ws?.close(); };
  }, []);

  useEffect(() => {
    let disposed = false, timer, previousStatus;
    const poll = async () => {
      try {
        const run = await requestJson('/api/ai/jobs/latest');
        if (disposed) return;
        setJobError('');
        setJob(run.id ? run : null);
        setIsScanningAll(run.status === 'running');
        setAiProgressMessage(run.diagnostics?.job?.message || (run.status === 'running' ? 'Поиск выполняется…' : ''));
        if (run.status === 'failed' && run.diagnostics?.job_state !== 'cancelled') setAiError(run.error || 'Поиск прерван. Очередь сохранена.');
        else setAiError('');
        if (previousStatus === 'running' && run.status !== 'running') fetchBackendLeads();
        previousStatus = run.status;
      } catch (err) { if (!disposed) setJobError(`Не удалось получить статус поиска: ${err.message}`); }
      if (!disposed) timer = setTimeout(poll, 2000);
    };
    poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, []);

  const handleStatusChange = async (leadId, newStatus) => {
    try {
      const updated = await requestJson(`${API_BASE}/api/leads/${leadId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus })
      });
      setLeads(prev => prev.map(l => l.id === leadId ? { ...l, status: updated.status } : l));
      setSelectedLead(prev => prev?.id === leadId ? { ...prev, status: updated.status } : prev);
      setBackendError('');
    } catch (err) {
      setBackendError(`Не удалось сохранить статус: ${err.message}`);
    }
  };

  const handleSaveNote = async (leadId, noteText) => {
    try {
      const updated = await requestJson(`${API_BASE}/api/leads/${leadId}/notes`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: noteText })
      });
      setLeads(prev => prev.map(l => l.id === leadId ? { ...l, notes: updated.notes } : l));
      setSelectedLead(prev => prev?.id === leadId ? { ...prev, notes: updated.notes } : prev);
      setBackendError('');
      return true;
    } catch (err) {
      setBackendError(`Не удалось сохранить заметку: ${err.message}`);
      return false;
    }
  };

  const handleFullScan = async () => {
    if (isScanningAll) return;
    setAiError(''); setIsScanningAll(true); setAiProgressMessage('Запуск поиска…');
    try {
      const run = await requestJson('/api/scan', { method: 'POST' });
      setJob(run);
    } catch (err) { setAiError(err.message); setIsScanningAll(false); }
  };
  const handleStop = async () => {
    if (!job?.id) return;
    try { await requestJson(`/api/ai/jobs/${job.id}/cancel`, { method: 'POST' }); setAiProgressMessage('Остановка поиска…'); }
    catch (err) { setAiError(err.message); }
  };

  const filteredLeads = leads.filter(lead => {
    if (leadTypeFilter === 'review' ? !lead.needsReview : lead.needsReview) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const match = 
        [lead.company, lead.contactName, lead.requestText, lead.phone, lead.industry]
          .some(value => String(value ?? '').toLowerCase().includes(q));
      if (!match) return false;
    }

    if (selectedIndustry !== "Все сферы" && selectedIndustry !== "Все 7 сфер" && lead.industry !== selectedIndustry) {
      return false;
    }

    if (selectedService !== "Все услуги" && lead.service !== selectedService) {
      return false;
    }

    if (onlyWithPhone && !lead.phone) {
      return false;
    }

    return true;
  });

  const primaryLeads = leads.filter(lead => !lead.needsReview);
  const ordersCount = primaryLeads.length;
  const reviewCount = leads.length - ordersCount;

  return (
    <div className="app-container">
      <div className="main-content">
        <Header 
          onFullScan={handleFullScan}
          onStop={handleStop}
          lastUpdated={lastUpdated}
          isScanningAll={isScanningAll}
          leadsCount={ordersCount}
          aiProgressMessage={aiProgressMessage}
        />

        <div className="content-body">
          {(aiError || backendError || jobError) && <div role="alert" style={{ padding: 18, marginBottom: 20, border: '1px solid #fda29b', background: '#fff4f2', color: '#b42318', borderRadius: 8 }}>
            <strong>{aiError || jobError ? 'Поиск не завершён. Сохранённую очередь можно продолжить следующим запуском.' : 'Не удалось выполнить операцию с данными.'}</strong>
            <p style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{aiError || backendError || jobError}</p>
          </div>}
          {isLoading && <p role="status">Загрузка базы…</p>}

            <>
              <StatsCards leads={primaryLeads} />
              <LeadTable 
                leads={filteredLeads}
                industries={[...new Set(leads.map(lead => lead.industry).filter(Boolean))]}
                totalCount={leadTypeFilter === 'review' ? reviewCount : ordersCount}
                onSelectLead={setSelectedLead}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                selectedIndustry={selectedIndustry}
                setSelectedIndustry={setSelectedIndustry}
                selectedService={selectedService}
                setSelectedService={setSelectedService}
                onlyWithPhone={onlyWithPhone}
                setOnlyWithPhone={setOnlyWithPhone}
                leadTypeFilter={leadTypeFilter}
                setLeadTypeFilter={setLeadTypeFilter}
                ordersCount={ordersCount}
                reviewCount={reviewCount}
                onStatusChange={handleStatusChange}
              />
            </>

        </div>
      </div>

      {/* Карточка компании (Lead Drawer, Раздел 8 ТЗ) */}
      {selectedLead && (
        <LeadDrawer 
          key={selectedLead.id}
          lead={selectedLead}
          onClose={() => setSelectedLead(null)}
          onStatusChange={handleStatusChange}
          onSaveNote={handleSaveNote}
        />
      )}
    </div>
  );
}
