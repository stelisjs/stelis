import { eventUnion, projection } from "stelisjs/events";
import {
  EnquiryReceived,
  OrderPlaced,
  QuoteAccepted,
  QuoteDeclined,
  QuoteDrafted,
  QuoteRevised,
  QuoteSent,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import type { Choice, QuoteStatus, QuoteTerms } from "../events/schema.ts";
import { patch } from "../utils/patch.ts";

export const SalesEvent = eventUnion(
  EnquiryReceived,
  QuoteDrafted,
  QuoteRevised,
  QuoteSent,
  QuoteAccepted,
  QuoteDeclined,
  OrderPlaced,
);

export interface Enquiry extends Choice {
  enquiryId: string;
  customerId: string;
  tileId: string;
  areaSqm: number;
  address?: string;
  message: string;
  receivedAt: string;
  quoteId?: string;
}

export interface Quote extends QuoteTerms {
  quoteId: string;
  enquiryId: string;
  status: QuoteStatus;
  sentAt?: string;
  decidedAt?: string;
  orderId?: string;
}

export interface Sales {
  enquiries: Record<string, Enquiry>;
  quotes: Record<string, Quote>;
}

export const noSales: Sales = { enquiries: {}, quotes: {} };

export function reduceSales(state: Sales, event: DomainEvent): Sales {
  switch (event.type) {
    case "EnquiryReceived": {
      const { at, ...enquiry } = event.payload;
      return {
        ...state,
        enquiries: {
          ...state.enquiries,
          [event.payload.enquiryId]: { ...enquiry, receivedAt: at },
        },
      };
    }
    case "QuoteDrafted":
      return {
        ...state,
        enquiries: patch(state.enquiries, event.payload.enquiryId, {
          quoteId: event.payload.quoteId,
        }),
        quotes: {
          ...state.quotes,
          [event.payload.quoteId]: { ...event.payload, status: "draft" },
        },
      };
    case "QuoteRevised":
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, event.payload),
      };
    case "QuoteSent":
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, {
          status: "sent",
          sentAt: event.payload.at,
        }),
      };
    case "QuoteAccepted":
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, {
          status: "accepted",
          decidedAt: event.payload.at,
        }),
      };
    case "QuoteDeclined":
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, {
          status: "declined",
          decidedAt: event.payload.at,
        }),
      };
    case "OrderPlaced":
      return {
        ...state,
        quotes: patch(state.quotes, event.payload.quoteId, {
          orderId: event.payload.orderId,
        }),
      };
    default:
      return state;
  }
}

export const sales = projection(SalesEvent, {
  initial: () => noSales,
  reduce: reduceSales,
});
