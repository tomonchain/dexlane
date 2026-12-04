-- Transporteurs hors de France (#222) : USPS, UPS, FedEx, Royal Mail, Evri, Deutsche Post, DHL, Canada Post et
-- Australia Post s'ajoutent à La Poste et Mondial Relay. La liste est celle de `CARRIERS` (packages/shared).
alter table shipments drop constraint shipments_carrier_check;
alter table shipments add constraint shipments_carrier_check check (carrier is null or carrier in (
  'LA_POSTE', 'MONDIAL_RELAY', 'USPS', 'UPS', 'FEDEX', 'ROYAL_MAIL', 'EVRI', 'DEUTSCHE_POST', 'DHL', 'CANADA_POST',
  'AUSTRALIA_POST', 'OTHER'));
