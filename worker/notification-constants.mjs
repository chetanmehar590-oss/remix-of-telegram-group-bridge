// Browser-safe notification constants (no mongodb imports) shared by the web app and the worker.
export const NOTIFICATION_TYPES = ['General','Important','Maintenance','Feature','Subscription','Payment','Referral','Forwarding','Account','Support','Custom'];
export const PRIORITIES = ['Low','Normal','High','Urgent'];
export const AUDIENCES = ['All Eligible Users','Selected Users','Active Users','Inactive Users','Free Plan Users','Basic Plan Users','Pro Plan Users','Premium Plan Users','New Users','Expired Subscription Users'];
export const REPEATS = ['None','Daily','Weekly','Monthly'];
export const AUTO_EVENTS = {
 backup_completed:{label:'Backup Completed',type:'Important',title:'Backup operation completed',message:'{{kind}} completed and was verified. Review Database & Backup for details.'},
 backup_failed:{label:'Backup Failed',type:'Important',title:'Backup operation failed',message:'{{kind}} failed. Review Database & Backup before retrying.'},
 welcome:{label:'Welcome to YONIC FORWARD PRO',type:'General',title:'Welcome to YONIC FORWARD PRO',message:'Hi {{name}}, your account is ready. Connect an account and add groups to start forwarding.'},
 subscription_activated:{label:'Subscription Activated',type:'Subscription',title:'Subscription activated',message:'Your {{plan}} plan is active until {{ends_at}}.'},
 subscription_expiring:{label:'Subscription Expiring Soon',type:'Subscription',title:'Subscription expiring soon',message:'Your {{plan}} plan expires on {{ends_at}}. Renew to keep your limits.'},
 subscription_expired:{label:'Subscription Expired',type:'Subscription',title:'Subscription expired',message:'Your {{plan}} plan has expired. You are now on the Free plan.'},
 payment_success:{label:'Payment Successful',type:'Payment',title:'Payment successful',message:'Your payment of {{amount}} was verified and added to your wallet.'},
 payment_failed:{label:'Payment Failed',type:'Payment',title:'Payment failed',message:'Your payment of {{amount}} could not be verified: {{reason}}.'},
 referral_reward:{label:'Referral Reward Received',type:'Referral',title:'Referral reward received',message:'A referral reward of {{amount}} was credited to your wallet.'},
 forwarding_started:{label:'Forwarding Task Started',type:'Forwarding',title:'Forwarding task started',message:'Task "{{task}}" started sending.'},
 forwarding_completed:{label:'Forwarding Task Completed',type:'Forwarding',title:'Forwarding task completed',message:'Task "{{task}}" finished. Only Telegram-acknowledged messages are counted.'},
 forwarding_failed:{label:'Forwarding Task Failed',type:'Forwarding',title:'Forwarding task failed',message:'Task "{{task}}" stopped with failed messages. Open Forwarding to review.'},
 account_disconnected:{label:'Account Disconnected',type:'Account',title:'Telegram account disconnected',message:'Account {{account}} was disconnected ({{reason}}). Reconnect it to keep forwarding.'},
 maintenance_started:{label:'Maintenance Started',type:'Maintenance',title:'Maintenance started',message:'{{message}}'},
 maintenance_completed:{label:'Maintenance Completed',type:'Maintenance',title:'Maintenance completed',message:'Maintenance is over. All features are available again.'},
 support_reply:{label:'Support Ticket Reply',type:'Support',title:'Support replied to your ticket',message:'{{message}}'},
 support_ticket_created:{label:'Support Ticket Created',type:'Support',title:'Ticket {{ticket}} created',message:'We received your ticket "{{subject}}". We will reply soon.'},
 support_status_changed:{label:'Support Ticket Status Changed',type:'Support',title:'Ticket {{ticket}} updated',message:'Your ticket status is now {{status}}.'},
 support_resolved:{label:'Support Ticket Resolved',type:'Support',title:'Ticket {{ticket}} resolved',message:'Your ticket "{{subject}}" was marked resolved. Reply if you still need help.'},
 support_reopened:{label:'Support Ticket Reopened',type:'Support',title:'Ticket {{ticket}} reopened',message:'Your ticket "{{subject}}" is open again.'},
 security_owner_login:{label:'Security: New Owner Login',type:'Important',title:'New Owner login',message:'The Owner account signed in from {{device}} ({{ip}}). If this was not you, revoke the session in Security.'},
 security_failed_logins:{label:'Security: Failed Login Attempts',type:'Important',title:'Failed sign-in attempts',message:'{{count}} failed sign-in attempts from {{ip}}. That address is blocked temporarily.'},
 security_suspicious:{label:'Security: Suspicious Activity',type:'Important',title:'Suspicious activity',message:'{{detail}}'},
 security_user_blocked:{label:'Security: User Blocked',type:'Important',title:'User blocked',message:'User {{user}} was blocked: {{reason}}'},
 security_changed:{label:'Security: Account Security Change',type:'Important',title:'Security change',message:'{{change}}'},
 security_session_revoked:{label:'Security: Session Revoked',type:'Important',title:'Session revoked',message:'{{detail}}'},
 security_unusual_api:{label:'Security: Unusual API Activity',type:'Important',title:'Unusual API activity',message:'{{detail}}'},
 support_closed:{label:'Support Ticket Closed',type:'Support',title:'Ticket {{ticket}} closed',message:'Your ticket "{{subject}}" was closed.'},
};
export const AUTO_EVENT_KEYS = Object.keys(AUTO_EVENTS);
