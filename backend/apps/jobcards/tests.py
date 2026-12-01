from datetime import datetime, timezone as dt_timezone

from django.test import TestCase

from apps.customers.models import Customer, CustomerAsset, GarageOwner
from apps.employees.models import Employee
from apps.services.models import Service
from apps.jobcards.models import JobCard
from apps.jobcards.serializers import FullJobCardCreateSerializer


def _job_card_payload(employee_id, **overrides):
    base = {
        'job_card_date': '2026-12-01',
        'vehicle_kilometers': '1000.00',
        'vehicle_entry_time': datetime(2026, 12, 1, 10, 0, tzinfo=dt_timezone.utc).isoformat(),
        'employee': employee_id,
    }
    base.update(overrides)
    return base


class VehicleOwnershipTransferTests(TestCase):
    """
    Covers the Step-1 owner-toggle matrix for job card creation:
    existing behaviour must be unchanged for every combination except
    "garage-owned vehicle + customer toggle", which must now transfer
    the vehicle's ownership to the newly entered customer.
    """

    def setUp(self):
        self.service = Service.objects.create(
            service_name='Wash', service_price='100.00',
        )
        self.employee = Employee.objects.create(
            employee_code='EMP001', employee_name='Test Employee',
            joining_date='2026-01-01', salary='10000.00',
        )

    def _services_payload(self):
        return [{'service_id': self.service.id, 'price_at_time': '100.00'}]

    # ── A: brand-new vehicle, customer toggle — unchanged ──────────────────
    def test_new_vehicle_new_customer(self):
        payload = {
            'job_card': _job_card_payload(self.employee.id),
            'customer': {
                'is_new': True, 'customer_name': 'Alice', 'phone_number': '9000000001',
            },
            'vehicle': {'is_new': True, 'vehicle_number': 'TN01AA0001', 'vehicle_type': 'four_wheeler'},
            'services': self._services_payload(),
        }
        serializer = FullJobCardCreateSerializer(data=payload)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        job_card = serializer.save()

        customer = Customer.objects.get(phone_number='9000000001')
        asset = CustomerAsset.objects.get(vehicle_number='TN01AA0001')
        self.assertEqual(asset.customer_id, customer.id)
        self.assertEqual(job_card.customer_id, customer.id)
        self.assertIsNone(job_card.garage_owner_id)

    # ── B: brand-new vehicle, garage toggle — unchanged ────────────────────
    def test_new_vehicle_new_garage(self):
        garage = GarageOwner.objects.create(
            name='Sathish', garage_name='Sathish Shed', phone_number='9111111111',
        )
        payload = {
            'job_card': _job_card_payload(self.employee.id),
            'garage_id': garage.id,
            'vehicle': {'is_new': True, 'vehicle_number': 'TN01BB0002', 'vehicle_type': 'four_wheeler'},
            'services': self._services_payload(),
        }
        serializer = FullJobCardCreateSerializer(data=payload)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        job_card = serializer.save()

        asset = CustomerAsset.objects.get(vehicle_number='TN01BB0002')
        self.assertEqual(asset.customer.garage_owner_id, garage.id)
        self.assertEqual(job_card.garage_owner_id, garage.id)

    # ── C: existing customer vehicle, customer toggle, same customer ──────
    def test_existing_vehicle_same_customer_unchanged(self):
        customer = Customer.objects.create(customer_name='Bob', phone_number='9000000003')
        asset = CustomerAsset.objects.create(
            customer=customer, vehicle_number='TN01CC0003', vehicle_type='four_wheeler',
        )
        payload = {
            'job_card': _job_card_payload(self.employee.id),
            'customer': {'is_new': False, 'id': customer.id},
            'vehicle': {'is_new': False, 'id': asset.id, 'vehicle_number': asset.vehicle_number},
            'services': self._services_payload(),
        }
        serializer = FullJobCardCreateSerializer(data=payload)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        job_card = serializer.save()

        asset.refresh_from_db()
        self.assertEqual(asset.customer_id, customer.id)
        self.assertEqual(job_card.customer_id, customer.id)

    # ── D: existing garage vehicle, garage toggle, same garage ─────────────
    def test_existing_vehicle_same_garage_unchanged(self):
        garage = GarageOwner.objects.create(
            name='Karthik', garage_name='A to Z', phone_number='8939304607',
        )
        proxy = Customer.objects.create(
            customer_name=garage.garage_name, phone_number=garage.phone_number, garage_owner=garage,
        )
        asset = CustomerAsset.objects.create(
            customer=proxy, vehicle_number='TN01DD0004', vehicle_type='four_wheeler',
        )
        payload = {
            'job_card': _job_card_payload(self.employee.id),
            'garage_id': garage.id,
            'vehicle': {'is_new': False, 'id': asset.id, 'vehicle_number': asset.vehicle_number},
            'services': self._services_payload(),
        }
        serializer = FullJobCardCreateSerializer(data=payload)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        job_card = serializer.save()

        asset.refresh_from_db()
        self.assertEqual(asset.customer_id, proxy.id)
        self.assertEqual(job_card.garage_owner_id, garage.id)
        self.assertEqual(Customer.objects.filter(garage_owner=garage).count(), 1)

    # ── E: existing customer vehicle, garage toggle — reassigned to garage ─
    def test_existing_customer_vehicle_picked_up_by_garage(self):
        original_owner = Customer.objects.create(customer_name='Carol', phone_number='9000000005')
        asset = CustomerAsset.objects.create(
            customer=original_owner, vehicle_number='TN01EE0005', vehicle_type='four_wheeler',
        )
        garage = GarageOwner.objects.create(
            name='Rockers', garage_name='Team Rockers', phone_number='9840888172',
        )
        payload = {
            'job_card': _job_card_payload(self.employee.id),
            'garage_id': garage.id,
            'vehicle': {'is_new': False, 'id': asset.id, 'vehicle_number': asset.vehicle_number},
            'services': self._services_payload(),
        }
        serializer = FullJobCardCreateSerializer(data=payload)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        job_card = serializer.save()

        asset.refresh_from_db()
        self.assertNotEqual(asset.customer_id, original_owner.id)
        self.assertEqual(asset.customer.garage_owner_id, garage.id)
        self.assertEqual(job_card.garage_owner_id, garage.id)
        self.assertEqual(job_card.customer_id, asset.customer_id)

    # ── F (the new feature): garage vehicle handed to a customer ───────────
    def test_existing_garage_vehicle_transferred_to_new_customer(self):
        garage = GarageOwner.objects.create(
            name='Naveen Naveen', garage_name='Siva', phone_number='9444142537',
            email='kandancarbikewash2024@gmail.com',
        )
        proxy = Customer.objects.create(
            customer_name=garage.garage_name, phone_number=garage.phone_number,
            email=garage.email, garage_owner=garage,
        )
        asset = CustomerAsset.objects.create(
            customer=proxy, vehicle_number='TN01FF0006', vehicle_type='four_wheeler',
        )
        payload = {
            'job_card': _job_card_payload(self.employee.id),
            # ownerType === "customer" path: frontend sends `customer`, not `garage_id`
            'customer': {'is_new': True, 'customer_name': 'Dinesh', 'phone_number': '9000000006'},
            'vehicle': {'is_new': False, 'id': asset.id, 'vehicle_number': asset.vehicle_number},
            'services': self._services_payload(),
        }
        serializer = FullJobCardCreateSerializer(data=payload)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        job_card = serializer.save()

        new_customer = Customer.objects.get(phone_number='9000000006')
        asset.refresh_from_db()

        self.assertEqual(asset.customer_id, new_customer.id)
        self.assertIsNone(job_card.garage_owner_id)
        self.assertEqual(job_card.customer_id, new_customer.id)
        # the garage's proxy customer must be left untouched
        proxy.refresh_from_db()
        self.assertEqual(proxy.garage_owner_id, garage.id)

    # ── Regression guard for the two-garages-one-email bug fixed earlier ──
    def test_two_garages_sharing_email_both_get_job_cards(self):
        garage_a = GarageOwner.objects.create(
            name='Naveen Naveen', garage_name='Siva', phone_number='9444142537',
            email='shared@example.com',
        )
        garage_b = GarageOwner.objects.create(
            name='Naveen Naveen', garage_name='Ragavendra Cars', phone_number='8056057143',
            email='shared@example.com',
        )
        for garage in (garage_a, garage_b):
            payload = {
                'job_card': _job_card_payload(self.employee.id),
                'garage_id': garage.id,
                'vehicle': {
                    'is_new': True,
                    'vehicle_number': f'TN01GG{garage.id:04d}',
                    'vehicle_type': 'four_wheeler',
                },
                'services': self._services_payload(),
            }
            serializer = FullJobCardCreateSerializer(data=payload)
            self.assertTrue(serializer.is_valid(), serializer.errors)
            serializer.save()  # must not raise IntegrityError

        self.assertEqual(
            Customer.objects.filter(email__iexact='shared@example.com').count(), 1,
        )
