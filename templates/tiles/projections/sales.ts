import { eventUnion, projection } from "stelisjs/events";
import {
  EnquiryReceived,
  EnquirySaved,
  OrderPlaced,
  QuoteAccepted,
  QuoteDeclined,
  QuoteDrafted,
  QuoteRevised,
  QuoteSent,
} from "../events/events.ts";
import type { DomainEvent } from "../events/domainEvent.ts";
import type { Choice, EnquiryDraft, QuoteStatus, QuoteTerms } from "../events/schema.ts";
import { patch } from "../utils/patch.ts";

export const SalesEvent = eventUnion(
  EnquirySaved,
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

export interface Draft extends EnquiryDraft {
  savedAt: string;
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
  drafts: Record<string, Draft>;
  enquiries: Record<string, Enquiry>;
  quotes: Record<string, Quote>;
}

export const noSales: Sales = { drafts: {}, enquiries: {}, quotes: {} };

export function reduceSales(state: Sales, event: DomainEvent): Sales {
  switch (event.type) {
    case "EnquirySaved": {
      const { at, ...draft } = event.payload;
      if (state.enquiries[draft.enquiryId]) return state;
      return {
        ...state,
        drafts: { ...state.drafts, [draft.enquiryId]: { ...draft, savedAt: at } },
      };
    }
    case "EnquiryReceived": {
      const { at, ...enquiry } = event.payload;
      const { [enquiry.enquiryId]: _sent, ...drafts } = state.drafts;
      return {
        ...state,
        drafts,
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
