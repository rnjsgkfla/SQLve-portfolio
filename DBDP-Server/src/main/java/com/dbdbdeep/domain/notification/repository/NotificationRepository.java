package com.dbdbdeep.domain.notification.repository;

import com.dbdbdeep.domain.notification.entity.Notification;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface NotificationRepository extends JpaRepository<Notification, UUID> {

    Page<Notification> findByRecipientNoOrderByCreatedAtDesc(String recipientNo, Pageable pageable);

    Page<Notification> findByRecipientNoAndReadAtIsNullOrderByCreatedAtDesc(String recipientNo, Pageable pageable);

    long countByRecipientNoAndReadAtIsNull(String recipientNo);

    Optional<Notification> findByIdAndRecipientNo(UUID id, String recipientNo);

    @Modifying
    @Query("update Notification n set n.readAt = :now where n.recipientNo = :recipient and n.readAt is null")
    int markAllRead(@Param("recipient") String recipientNo, @Param("now") Instant now);
}
