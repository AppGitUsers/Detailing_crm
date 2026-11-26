from decimal import Decimal
from datetime import timedelta
from django.utils import timezone as dj_timezone
from django.db.models import Value
from django.db.models.functions import Upper, Replace

JOB_CARD_GAP_HOURS = 24


def recalculate_total(job_card):
    services_base = sum(s.price_at_time for s in job_card.job_card_services.all())
    sales_total   = sum(sp.quantity * sp.unit_price for sp in job_card.sales_products.all())
    gst           = services_base * job_card.gst_percent / Decimal('100')
    job_card.base_amount  = services_base + sales_total
    job_card.gst_amount   = gst
    job_card.total_amount = services_base + sales_total + gst
    job_card.save(update_fields=['base_amount', 'gst_amount', 'total_amount'])


def compute_gst_split(job_card, amount):
    """
    Returns (gst_collected, base_collected) for a new payment of `amount`.
    GST-first: remaining GST liability is cleared before base amount.
    Call BEFORE saving the new payment so it isn't included in the sum.
    """
    already_gst = sum(
        p.gst_collected or Decimal('0')
        for p in job_card.payments.all()
    )
    remaining_gst  = max(Decimal('0'), (job_card.gst_amount or Decimal('0')) - already_gst)
    gst_collected  = min(amount, remaining_gst)
    base_collected = amount - gst_collected
    return gst_collected, base_collected


def recompute_payment_gst(job_card):
    """
    Recomputes gst_collected / base_collected for ALL existing payments on a job card
    in chronological order. Call after a payment is deleted so subsequent payments
    are corrected (deleting payment 1 frees up GST room for payment 2+).
    """
    from apps.jobcards.models import JobCardPayment
    payments = list(job_card.payments.order_by('payment_date', 'created_at'))
    gst_limit      = job_card.gst_amount or Decimal('0')
    cumulative_gst = Decimal('0')
    for p in payments:
        remaining      = max(Decimal('0'), gst_limit - cumulative_gst)
        p.gst_collected  = min(p.amount, remaining)
        p.base_collected = p.amount - p.gst_collected
        cumulative_gst  += p.gst_collected
    if payments:
        JobCardPayment.objects.bulk_update(payments, ['gst_collected', 'base_collected'])


def _clean_vehicle_number(number):
    """'tn09 br-2456' -> 'TN09BR2456' (letters and digits only, uppercase)."""
    return ''.join(ch for ch in str(number or '').upper() if ch.isalnum())


def check_vehicle_24h(vehicle_number):
    """
    24-hour rule: only one job card per vehicle within JOB_CARD_GAP_HOURS.
    Returns None if a new job card is allowed, otherwise a dict with block details.
    Ignores spaces, dashes and upper/lower case, so 'TN09 BR-2456' == 'tn09br2456'.
    Used by: FullJobCardCreateSerializer.validate() and VehicleJobCardCheckView.
    """
    from apps.jobcards.models import JobCard

    wanted = _clean_vehicle_number(vehicle_number)
    if not wanted:
        return None

    last_jc = (JobCard.objects
               .annotate(clean_no=Upper(Replace(Replace('customer_asset__vehicle_number',
                                                        Value(' '), Value('')),
                                                Value('-'), Value(''))))
               .filter(clean_no=wanted)
               .order_by('-vehicle_entry_time')
               .first())
    if not last_jc:
        return None

    next_allowed = last_jc.vehicle_entry_time + timedelta(hours=JOB_CARD_GAP_HOURS)
    now = dj_timezone.now()
    if now >= next_allowed:
        return None

    remaining = next_allowed - now
    hours, rem = divmod(int(remaining.total_seconds()), 3600)
    return {
        'job_card_id':     last_jc.id,
        'job_card_number': last_jc.job_card_number,
        'job_card_status': last_jc.job_card_status,
        'last_entry_time': dj_timezone.localtime(last_jc.vehicle_entry_time).strftime('%d-%m-%Y %I:%M %p'),
        'next_allowed_at': dj_timezone.localtime(next_allowed).strftime('%d-%m-%Y %I:%M %p'),
        'remaining_text':  f'{hours}h {rem // 60}m',
    }