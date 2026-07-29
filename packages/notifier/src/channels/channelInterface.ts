export interface NotificationPayload {
  event: "incident_opened" | "incident_resolved";
  incidentId: string;
  serviceId: string;
  serviceName?: string;
  ruleId: string;
  summary: string;
  timestamp: string;
}

export interface NotificationChannel {
  name: string;
  send(payload: NotificationPayload): Promise<void>;
}
