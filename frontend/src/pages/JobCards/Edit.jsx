import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, Save } from 'lucide-react';
import PageHeader from '../../components/PageHeader';
import Button from '../../components/Button';
import Loading from '../../components/Loading';
import { Field, Input, Select, Textarea } from '../../components/Field';
import { useToast } from '../../components/Toast';
import VehicleAutocomplete from '../../components/VehicleAutocomplete';
import { getJobCard, editJobCardDetails } from '../../api/jobcards';
import { listVehicleCompanies, createVehicleCompany, listVehicleModels, createVehicleModel, listVehicleColours, createVehicleColour } from '../../api/customers';
import { listEmployees } from '../../api/employees';
import { extractError } from '../../api/axios';

const toLocalDT = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const VEHICLE_TYPES = [
  { value: 'two_wheeler', label: 'Two Wheeler' },
  { value: 'four_wheeler', label: 'Four Wheeler' },
  { value: 'three_wheeler', label: 'Three Wheeler' },
  { value: 'other', label: 'Other' },
];

const SUB_TYPES = [
  { value: 'sedan', label: 'Sedan' },
  { value: 'compact_suv', label: 'Compact SUV' },
  { value: 'suv', label: 'SUV' },
  { value: 'hatchback', label: 'Hatchback' },
  { value: 'four_wheeler_others', label: '4-Wheeler Others' },
];

/* Build the form values from the job card API response */
function formFromJob(j) {
  return {
    // job card
    job_card_date: j.job_card_date || '',
    vehicle_kilometers: j.vehicle_kilometers ?? '',
    vehicle_entry_time: toLocalDT(j.vehicle_entry_time),
    vehicle_exit_time: toLocalDT(j.vehicle_exit_time),
    vehicle_expected_exit_time: toLocalDT(j.vehicle_expected_exit_time),
    complaints: j.complaints || '',
    employee: j.employee ? String(j.employee) : '',
    gst_percent: j.gst_percent ?? '18',
    vehicle_sub_type: j.vehicle_sub_type || '',
    // customer
    customer_name: j.customer_name || '',
    customer_phone: j.phone_number || '',
    customer_email: j.customer_email || '',
    // vehicle
    vehicle_number: j.vehicle_number || '',
    vehicle_type: j.vehicle_type || 'other',
    vehicle_company: j.vehicle_company || '',
    vehicle_model: j.vehicle_model || '',
    vehicle_colour: j.vehicle_colour || '',
  };
}

/* Convert one form value into what the API expects */
function toApiValue(key, value) {
  switch (key) {
    case 'vehicle_kilometers':
      return value === '' ? null : Number(value);
    case 'gst_percent':
      return Number(value);
    case 'employee':
      return Number(value);
    case 'vehicle_entry_time':
    case 'vehicle_exit_time':
    case 'vehicle_expected_exit_time':
      return value ? new Date(value).toISOString() : null;
    case 'vehicle_sub_type':
      return value || null;
    default:
      return typeof value === 'string' ? value.trim() : value;
  }
}

export default function JobCardEdit() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [employees, setEmployees] = useState([]);
  const [job, setJob] = useState(null);
  const [initial, setInitial] = useState(null); // original values — used to send only changed fields
  const [form, setForm] = useState(null);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const [j, emps] = await Promise.all([getJobCard(id), listEmployees()]);
        setJob(j);
        setEmployees(Array.isArray(emps) ? emps : (emps.results || []));
        const f = formFromJob(j);
        setInitial(f);
        setForm(f);
      } catch (err) {
        toast.error(extractError(err));
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [id]); // eslint-disable-line

  const upd = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const isGarage = !!job?.garage_owner_id;
  const isCompleted = job?.job_card_status === 'COMPLETED';

  const validate = () => {
    const e = {};
    if (!form.job_card_date) e.job_card_date = 'Required';
    if (form.vehicle_kilometers !== '' && isNaN(Number(form.vehicle_kilometers))) e.vehicle_kilometers = 'Must be a number';
    if (!form.vehicle_entry_time) e.vehicle_entry_time = 'Required';
    if (!form.vehicle_number.trim()) e.vehicle_number = 'Required';
    if (form.gst_percent === '' || isNaN(Number(form.gst_percent)) || Number(form.gst_percent) < 0 || Number(form.gst_percent) > 100) {
      e.gst_percent = 'Enter 0 – 100';
    }
    if (!isGarage) {
      const phone = form.customer_phone.replace(/\D/g, '');
      if (phone.length !== 10) e.customer_phone = 'Enter a 10-digit phone number';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async () => {
    if (!validate()) return;

    /* Send only the fields that actually changed */
    const payload = {};
    Object.keys(form).forEach((k) => {
      if (isGarage && k.startsWith('customer_')) return; // garage cards: customer is the garage proxy
      if (k === 'employee' && !form.employee) return;     // employee cannot be cleared
      if (String(form[k] ?? '') !== String(initial[k] ?? '')) {
        payload[k] = toApiValue(k, form[k]);
      }
    });
    if (form.vehicle_type !== 'four_wheeler' && initial.vehicle_sub_type) {
      payload.vehicle_sub_type = null; // body type only applies to four-wheelers
    }

    if (Object.keys(payload).length === 0) {
      toast.success('No changes to save');
      navigate(`/jobcards/${id}`);
      return;
    }

    setSubmitting(true);
    try {
      await editJobCardDetails(id, payload);
      toast.success('Job card updated');
      navigate(`/jobcards/${id}`);
    } catch (err) {
      /* Show field errors from the backend next to the inputs */
      const data = err?.response?.data;
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const fieldErrors = {};
        Object.entries(data).forEach(([k, v]) => { fieldErrors[k] = Array.isArray(v) ? v[0] : String(v); });
        setErrors((prev) => ({ ...prev, ...fieldErrors }));
      }
      toast.error(extractError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <Loading />;
  if (!job || !form) return <div className="text-gray-400 p-4">Job card not found</div>;

  /* Completed card + not admin → no editing */
  if (job.can_edit === false) {
    return (
      <div>
        <PageHeader
          title={`Edit Job Card — ${job.job_card_number}`}
          breadcrumbs={
            <Link to={`/jobcards/${id}`} className="hover:text-gray-300 inline-flex items-center gap-1">
              <ChevronLeft size={12} /> Back to Job Card
            </Link>
          }
        />
        <div className="mt-4 max-w-3xl rounded-xl border border-border bg-bg-card p-6 text-sm text-gray-400">
          This job card is completed. Only an admin can edit it.
        </div>
      </div>
    );
  }

  const vehicleType = form.vehicle_type;

  return (
    <div>
      <PageHeader
        title={`Edit Job Card — ${job.job_card_number}`}
        subtitle={`${job.customer_name || ''} · ${job.vehicle_number || ''}`}
        breadcrumbs={
          <Link to={`/jobcards/${id}`} className="hover:text-gray-300 inline-flex items-center gap-1">
            <ChevronLeft size={12} /> Back to Job Card
          </Link>
        }
      />

      <div className="bg-bg-card border border-border rounded-xl p-4 sm:p-6 max-w-3xl mt-4 space-y-6">

        {isCompleted && (
          <div className="rounded-lg border border-amber-700/50 bg-amber-900/20 px-4 py-2.5 text-sm text-amber-200">
            You are editing a <span className="font-semibold">completed</span> job card (admin).
          </div>
        )}

        {/* ── Customer ── */}
        <div>
          <h3 className="text-sm font-semibold text-gray-200 mb-1">Customer</h3>
          {isGarage ? (
            <p className="text-xs text-gray-500">
              Garage job card: <span className="text-gray-300">{job.garage_name}</span>. Edit garage details from the Garages tab.
            </p>
          ) : (
            <>
              <p className="text-xs text-gray-500 mb-4">
                Changes update the customer record everywhere, not just this job card.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <Field label="Customer Name" error={errors.customer_name}>
                  <Input value={form.customer_name} onChange={(e) => upd('customer_name', e.target.value)} />
                </Field>
                <Field label="Phone Number" required error={errors.customer_phone}>
                  <Input
                    value={form.customer_phone}
                    maxLength={10}
                    onChange={(e) => upd('customer_phone', e.target.value.replace(/\D/g, '').slice(0, 10))}
                  />
                </Field>
                <Field label="Email" error={errors.customer_email}>
                  <Input type="email" value={form.customer_email} onChange={(e) => upd('customer_email', e.target.value)} />
                </Field>
              </div>
            </>
          )}
        </div>

        {/* ── Vehicle ── */}
        <div>
          <h3 className="text-sm font-semibold text-gray-200 mb-1">Vehicle</h3>
          <p className="text-xs text-gray-500 mb-4">
            Changes update this vehicle on all its job cards.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="Vehicle Number" required error={errors.vehicle_number}>
              <Input
                value={form.vehicle_number}
                onChange={(e) => upd('vehicle_number', e.target.value.toUpperCase())}
                style={{ textTransform: 'uppercase' }}
              />
            </Field>
            <Field label="Vehicle Type" error={errors.vehicle_type}>
              <Select
                value={vehicleType}
                onChange={(e) => {
                  upd('vehicle_type', e.target.value);
                  if (e.target.value !== 'four_wheeler') upd('vehicle_sub_type', '');
                }}
              >
                {VEHICLE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </Select>
            </Field>
            {vehicleType === 'four_wheeler' ? (
              <Field label="Body Type" error={errors.vehicle_sub_type}>
                <Select value={form.vehicle_sub_type} onChange={(e) => upd('vehicle_sub_type', e.target.value)}>
                  <option value="">Select…</option>
                  {SUB_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                </Select>
              </Field>
            ) : <div className="hidden md:block" />}

            <VehicleAutocomplete
              label="Company / Make"
              value={form.vehicle_company}
              onChange={(v) => upd('vehicle_company', v)}
              onSelect={(name, isNew) => {
                upd('vehicle_company', name);
                upd('vehicle_model', '');
                if (isNew) createVehicleCompany({ name, vehicle_type: vehicleType });
              }}
              fetchOptions={(q) => listVehicleCompanies({ q, vehicle_type: vehicleType })}
              onCreate={(name) => createVehicleCompany({ name, vehicle_type: vehicleType })}
              placeholder="e.g. Honda"
            />
            <VehicleAutocomplete
              label="Model"
              value={form.vehicle_model}
              onChange={(v) => upd('vehicle_model', v)}
              onSelect={(name, isNew) => {
                upd('vehicle_model', name);
                if (isNew) createVehicleModel({ name, company_name: form.vehicle_company });
              }}
              fetchOptions={(q) => listVehicleModels({ q, company: form.vehicle_company })}
              onCreate={(name) => createVehicleModel({ name, company_name: form.vehicle_company })}
              placeholder="e.g. City"
            />
            <VehicleAutocomplete
              label="Colour"
              value={form.vehicle_colour}
              onChange={(v) => upd('vehicle_colour', v)}
              onSelect={(name, isNew) => {
                upd('vehicle_colour', name);
                if (isNew) createVehicleColour({ name });
              }}
              fetchOptions={(q) => listVehicleColours({ q })}
              onCreate={(name) => createVehicleColour({ name })}
              placeholder="e.g. White"
            />
          </div>
        </div>

        {/* ── Job card details ── */}
        <div>
          <h3 className="text-sm font-semibold text-gray-200 mb-4">Job Card Details</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Date" required error={errors.job_card_date}>
              <Input type="date" value={form.job_card_date} onChange={(e) => upd('job_card_date', e.target.value)} />
            </Field>
            <Field label="Vehicle KM" error={errors.vehicle_kilometers}>
              <Input type="number" step="0.01" value={form.vehicle_kilometers} onChange={(e) => upd('vehicle_kilometers', e.target.value)} />
            </Field>
            <Field label="Entry Time" required error={errors.vehicle_entry_time}>
              <Input type="datetime-local" value={form.vehicle_entry_time} onChange={(e) => upd('vehicle_entry_time', e.target.value)} />
            </Field>
            <Field label="Expected Exit Time" error={errors.vehicle_expected_exit_time}>
              <Input type="datetime-local" value={form.vehicle_expected_exit_time} onChange={(e) => upd('vehicle_expected_exit_time', e.target.value)} />
            </Field>
            {isCompleted && (
              <Field label="Exit Time" error={errors.vehicle_exit_time}>
                <Input type="datetime-local" value={form.vehicle_exit_time} onChange={(e) => upd('vehicle_exit_time', e.target.value)} />
              </Field>
            )}
            <Field label="Employee" error={errors.employee}>
              <Select value={form.employee} onChange={(e) => upd('employee', e.target.value)}>
                <option value="">Select employee…</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>{emp.employee_name}</option>
                ))}
              </Select>
            </Field>
            <Field label="GST %" error={errors.gst_percent}>
              <Input type="number" step="0.01" min="0" max="100" value={form.gst_percent} onChange={(e) => upd('gst_percent', e.target.value)} />
            </Field>
            <div className="md:col-span-2">
              <Field label="Complaints / Notes" error={errors.complaints}>
                <Textarea rows={3} value={form.complaints} onChange={(e) => upd('complaints', e.target.value)} />
              </Field>
            </div>
          </div>
          <p className="text-xs text-gray-500 mt-3">
            Services, staff, products and sales items are edited on the job card page.
          </p>
        </div>

        {/* ── Actions ── */}
        <div className="flex justify-between items-center pt-4 border-t border-border">
          <Link to={`/jobcards/${id}`}>
            <Button variant="ghost"><ChevronLeft size={14} /> Cancel</Button>
          </Link>
          <Button variant="success" loading={submitting} onClick={submit}>
            <Save size={14} /> Save Changes
          </Button>
        </div>
      </div>
    </div>
  );
}