/**
 * Carrier & TMS Shipping Gateway (Thailand Logistics)
 * WMS Smart Enterprise - Phase 2
 */

export type CarrierCode = 'FLASH_EXPRESS' | 'KERRY_EXPRESS' | 'JT_EXPRESS' | 'THAILAND_POST_EMS';

export interface CarrierShipmentRequest {
  orderId: string;
  orderNo: string;
  carrierCode: CarrierCode;
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
  packageWeightKg?: number;
  itemCount: number;
  codAmount?: number;
  sender?: { name?: string; phone?: string; address?: string };
}

export interface CarrierShipmentResult {
  /** true = no real carrier API was called; the tracking number is fake. */
  simulated: boolean;
  trackingNumber: string;
  carrierCode: CarrierCode;
  carrierName: string;
  awbUrl: string;
  shippingFee: number;
  serviceType: string;
  estimatedDeliveryDays: string;
  awbLabelPayload: {
    orderNo: string;
    trackingNumber: string;
    barcodeData: string;
    carrierName: string;
    sender: { name: string; phone: string; address: string };
    recipient: { name: string; phone: string; address: string };
    cod: number;
    weightKg: number;
  };
}

// SIMULATED: no carrier API integration yet. Numbers carry a SIM- prefix so a
// fake AWB can never be handed to a customer as a real tracking number.
export function generateTrackingNumber(carrier: CarrierCode): string {
  const randDigits = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');

  switch (carrier) {
    case 'FLASH_EXPRESS':
      return `SIM-TH${randDigits(10)}F`;
    case 'KERRY_EXPRESS':
      return `SIM-KER${randDigits(9)}`;
    case 'JT_EXPRESS':
      return `SIM-888${randDigits(9)}`;
    case 'THAILAND_POST_EMS':
      return `SIM-ED${randDigits(8)}TH`;
    default:
      return `SIM-TRK-${randDigits(10)}`;
  }
}

export async function dispatchCarrierShipment(req: CarrierShipmentRequest): Promise<CarrierShipmentResult> {
  const trackingNumber = generateTrackingNumber(req.carrierCode);
  const weight = req.packageWeightKg || 1.5;

  let carrierName = 'Flash Express';
  let baseRate = 35;
  let deliveryDays = '1-2 วันทำการ';

  if (req.carrierCode === 'KERRY_EXPRESS') {
    carrierName = 'Kerry Express (KEX)';
    baseRate = 45;
    deliveryDays = '1 วันทำการ';
  } else if (req.carrierCode === 'JT_EXPRESS') {
    carrierName = 'J&T Express';
    baseRate = 32;
    deliveryDays = '1-2 วันทำการ';
  } else if (req.carrierCode === 'THAILAND_POST_EMS') {
    carrierName = 'ไปรษณีย์ไทย (EMS Express)';
    baseRate = 40;
    deliveryDays = '1-2 วันทำการ';
  }

  const shippingFee = baseRate + Math.max(0, Math.ceil(weight - 1) * 15);

  return {
    simulated: true,
    trackingNumber,
    carrierCode: req.carrierCode,
    carrierName,
    awbUrl: `/api/carrier/label?trk=${trackingNumber}`,
    shippingFee,
    serviceType: 'Next Day Express Standard',
    estimatedDeliveryDays: deliveryDays,
    awbLabelPayload: {
      orderNo: req.orderNo,
      trackingNumber,
      barcodeData: trackingNumber,
      carrierName,
      sender: {
        name: req.sender?.name || 'NEXUS WMS',
        phone: req.sender?.phone || '',
        address: req.sender?.address || '',
      },
      recipient: {
        name: req.recipientName,
        phone: req.recipientPhone,
        address: req.recipientAddress
      },
      cod: req.codAmount || 0,
      weightKg: weight
    }
  };
}
