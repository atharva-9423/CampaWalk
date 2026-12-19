# CAMPA WALK — Firebase Realtime Database Structure

Primary database: **Firebase Realtime Database** (no direct password storage; passwords are managed exclusively by Firebase Authentication).

## Top-Level Nodes

### `institutes/{instituteId}`
- `instituteId`, `instituteName`, `institutionCode`
- `city`, `state`
- `allowedEmailDomains`: optional string array enforcing institutional email verification
- `authorizedAdministrators`: map of `{ [firebaseUid]: true }`
- `coverageConfiguration`: `{ minLat, maxLat, minLng, maxLng, label, updatedAt }`
- `createdAt`, `updatedAt`

### `students/{firebaseUid}`
- `studentId`, `firebaseUid`, `fullName`, `email`
- `enrollmentNumber`, `instituteId`, `instituteName`
- `preferredTravelCategory`: `pedestrian | cyclist | two_wheeler | car | heavy_vehicle`
- `role`: `"student"`
- `createdAt`, `updatedAt`

### `administrators/{firebaseUid}`
- `adminId`, `firebaseUid`, `instituteId`, `name`, `email`
- `permissions`: string array
- `active`: boolean
- `createdAt`

### `hazardReports/{reportId}`
- `reportId`, `studentUid`, `studentId`, `studentName`, `instituteId`
- `category`, `categoryLabel`, `description`
- `latitude`, `longitude`, `locationLabel`, `imageUrl`
- `status`: `SUBMITTED | UNDER_REVIEW | VERIFIED | ACTION_ASSIGNED | RESOLVED | REJECTED`
- `adminNotes`, `rejectionReason`, `duplicateOfReportId`, `resolutionDescription`
- `assignedTo`, `assignedDepartment`
- `submittedAt`, `updatedAt`, `verifiedAt`, `resolvedAt`
- `statusHistory/{pushId}`: immutable timeline entries

### `issueManagement/{issueId}`
- `issueId`, `reportId`, `instituteId`, `assignedTo`, `department`
- `actionNotes`, `resolutionDescription`, `status`, `assignedBy`, `assignedAt`, `resolvedAt`, `updatedAt`

### `routeAssessments/{assessmentId}`
- `assessmentId`, `studentUid`, `studentId`, `instituteId`
- `origin`, `destination`, `travelCategory`, `provider`, `providerProfile`
- `routeInformation`, `riskAssessment`, `assessmentTimestamp`

### `notifications/{firebaseUid}/{notificationId}`
- `notificationId`, `recipientId`, `title`, `message`, `readStatus`, `metadata`, `createdAt`, `readAt`

### `fcmTokens/{firebaseUid}`
- `token`, `updatedAt`

### `adminActivityLogs/{instituteId}/{logId}`
- `logId`, `instituteId`, `adminUid`, `adminName`, `action`, `targetId`, `details`, `timestamp`
